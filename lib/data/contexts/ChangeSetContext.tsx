"use client";

import React, { createContext, useContext, useState, useCallback, useRef } from "react";
import { ulid } from "ulid";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { ChangeSetRepository } from "../repositories/ChangeSetRepository";
import type { ChangeSet as DbChangeSet, ChangeRequest as DbChangeRequest } from "../types";
import type { ChangeRequest, ChangeSetStatus, ChangeSetMetadata, ExecutionError } from "@/lib/ai/types";
import { mergeChangeRequest } from "@/lib/ai/transformation";
import { ProposalClosedError } from "@/lib/ai/proposal-closed";
import type { AgentChat } from "@/lib/ai/agent-chat";

// Re-export types for backward compatibility
export type { ChangeRequest, ChangeSetStatus, ChangeSetMetadata };

// Context data interface
export interface ChangeSetContextData {
  // State
  status: ChangeSetStatus;
  keyedBuffer: Map<string, ChangeRequest>; // Key = entityType:entityId
  metadata: ChangeSetMetadata | null;
  currentChangeSetId: string | null;
  lastError: ExecutionError | null; // BUG-012: Classified error for AI recovery

  /**
   * Called with the proposal on the card when the user taps Approve, Discard or
   * Request Changes, before anything else. True for the first tap only: a later
   * one, on any of the three, must do nothing.
   */
  takeDecision: (changeSetId: string | null) => boolean;
  /** Whether the user has decided on this proposal. Its approval may still be being saved. */
  isDecided: (changeSetId: string | null) => boolean;

  /**
   * The conversation the proposal belongs to. Kept here and not in the Agent tab,
   * so the AI still hears the decision of a user who left the tab and came back.
   */
  keptChat: () => AgentChat | null;
  keepChat: (chat: AgentChat) => void;

  // Actions
  addChangeRequest: (key: string, request: Omit<ChangeRequest, "id" | "createdAt" | "executionOrder" | "changesetId">) => void;
  removeChangeRequest: (key: string) => void;
  resetChangeSet: () => void; // The AI's resetChangeSet: refused while the user is deciding
  transitionToPendingApproval: (metadata: ChangeSetMetadata, db: SQLiteDBConnection) => Promise<string>; // Returns changeset ID
  transitionToBuilding: () => void;
  transitionToExecuting: () => void; // The user approved, and it is being saved
  transitionToApproved: () => void;
  transitionToRejected: (reason?: string) => void;
  transitionToExecutionFailed: (error?: ExecutionError) => void; // BUG-012: Accept classified error

  // Utility
  getBufferAsArray: () => ChangeRequest[];
  getNextExecutionOrder: () => number;
}

const ChangeSetContext = createContext<ChangeSetContextData>({
  status: "idle",
  keyedBuffer: new Map(),
  metadata: null,
  currentChangeSetId: null,
  lastError: null,
  takeDecision: () => false,
  isDecided: () => false,
  keptChat: () => null,
  keepChat: () => {},
  addChangeRequest: () => {},
  removeChangeRequest: () => {},
  resetChangeSet: () => {},
  transitionToPendingApproval: async () => "",
  transitionToBuilding: () => {},
  transitionToExecuting: () => {},
  transitionToApproved: () => {},
  transitionToRejected: () => {},
  transitionToExecutionFailed: () => {},
  getBufferAsArray: () => [],
  getNextExecutionOrder: () => 0,
});

export const useChangeSet = () => useContext(ChangeSetContext);

/** Statuses in which the AI may still change the proposal. */
const OPEN_FOR_CHANGES: ChangeSetStatus[] = ["idle", "building", "execution_failed"];

/** Statuses in which the proposal is on the card, waiting for the user's decision. */
const AWAITING_DECISION: ChangeSetStatus[] = ["pending_approval", "executing"];

const WAITING_FOR_DECISION =
  "A proposal is waiting for the user's decision, so nothing was changed. Make further changes after the user approves, discards or asks for changes.";
const JUST_DECIDED = "The last proposal was just approved or discarded, so nothing was changed. Try again.";

/** The buffer's requests in the order they are applied. */
function inOrder(buffer: Map<string, ChangeRequest>): ChangeRequest[] {
  return Array.from(buffer.values()).sort((a, b) => a.executionOrder - b.executionOrder);
}

export const ChangeSetProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatusState] = useState<ChangeSetStatus>("idle");
  const [keyedBuffer, setKeyedBuffer] = useState<Map<string, ChangeRequest>>(new Map());

  // The buffer and status as of the last action, not the last render. The AI
  // can make several calls in one step before React renders, for example a
  // change and then confirmChangeSet. Every action and every reader during a
  // step uses these, so what is saved for approval is what the card shows.
  const bufferRef = useRef<Map<string, ChangeRequest>>(new Map());
  const statusRef = useRef<ChangeSetStatus>("idle");

  const setBuffer = useCallback((next: Map<string, ChangeRequest>) => {
    bufferRef.current = next;
    setKeyedBuffer(next);
  }, []);

  const setStatus = useCallback((next: ChangeSetStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  /**
   * Refuse to change the proposal while the user is deciding on it (or it has
   * just been decided), so what they approve is what the card showed them.
   */
  const assertOpenForChanges = useCallback(() => {
    const current = statusRef.current;
    if (OPEN_FOR_CHANGES.includes(current)) return;
    throw new ProposalClosedError(AWAITING_DECISION.includes(current) ? WAITING_FOR_DECISION : JUST_DECIDED);
  }, []);
  const [metadata, setMetadata] = useState<ChangeSetMetadata | null>(null);
  const [currentChangeSetId, setCurrentChangeSetId] = useState<string | null>(null);
  const [lastError, setLastError] = useState<ExecutionError | null>(null); // BUG-012

  // The last proposal the user decided on. Kept here and not in the Agent tab,
  // because the card is still there if they leave the tab and come back while
  // an approval is being saved. Never cleared: every confirmation has a new id.
  const decidedIdRef = useRef<string | null>(null);
  const takeDecision = useCallback((changeSetId: string | null) => {
    if (!changeSetId || decidedIdRef.current === changeSetId) return false;
    decidedIdRef.current = changeSetId;
    return true;
  }, []);
  const isDecided = useCallback((changeSetId: string | null) => !!changeSetId && decidedIdRef.current === changeSetId, []);

  const chatRef = useRef<AgentChat | null>(null);
  const keptChat = useCallback(() => chatRef.current, []);
  const keepChat = useCallback((chat: AgentChat) => {
    chatRef.current = chat;
  }, []);

  /**
   * Get next execution order (current value, doesn't increment)
   */
  const getNextExecutionOrder = useCallback(() => {
    return Math.max(-1, ...Array.from(bufferRef.current.values(), (r) => r.executionOrder)) + 1;
  }, []);

  /**
   * Add or update a change request in the keyed buffer (upsert semantics)
   * Key format: "entityType:entityId"
   */
  const addChangeRequest = useCallback((key: string, request: Omit<ChangeRequest, "id" | "createdAt" | "executionOrder" | "changesetId">) => {
    assertOpenForChanges();
    // Worked out from the buffer as of the last action, so each call of an AI
    // step sees the ones before it.
    const prev = bufferRef.current;
    const existingRequest = prev.get(key);
    const merged = mergeChangeRequest(existingRequest, request);
    if (!merged) return;

    // For updates, preserve execution order; for new entries, assign next order
    const executionOrder = existingRequest
      ? existingRequest.executionOrder
      : Math.max(-1, ...Array.from(prev.values(), (r) => r.executionOrder)) + 1;

    const next = new Map(prev);
    next.set(key, {
      id: ulid(),
      createdAt: new Date().toISOString(),
      executionOrder,
      ...merged,
    });
    setBuffer(next);

    // Auto-transition to building if currently idle
    if (statusRef.current === "idle") {
      setStatus("building");
    }
  }, [assertOpenForChanges, setBuffer, setStatus]);

  /**
   * Remove a change request from the keyed buffer (DISCARD action)
   */
  const removeChangeRequest = useCallback((key: string) => {
    assertOpenForChanges();
    const next = new Map(bufferRef.current);
    next.delete(key);
    setBuffer(next);
  }, [assertOpenForChanges, setBuffer]);

  /**
   * Clear the entire keyed buffer and reset to idle
   */
  const clearBuffer = useCallback(() => {
    setBuffer(new Map());
    setMetadata(null);
    setCurrentChangeSetId(null);
    setLastError(null); // BUG-012: Clear error on reset
    setStatus("idle");
  }, [setBuffer, setStatus]);

  /**
   * The AI's resetChangeSet: drop the draft and start again. Refused while the
   * user is deciding: the card would go while the proposal stays pending, and
   * its confirmChangeSet would never get a result. Allowed once the user has
   * decided, as the buffer is about to be cleared then anyway.
   */
  const resetChangeSet = useCallback(() => {
    if (AWAITING_DECISION.includes(statusRef.current)) throw new ProposalClosedError(WAITING_FOR_DECISION);
    clearBuffer();
  }, [clearBuffer]);

  /**
   * Transition from building to pending_approval
   * Snapshots the keyed buffer, persists to database, and prepares for user review
   */
  const transitionToPendingApproval = useCallback(async (meta: ChangeSetMetadata, db: SQLiteDBConnection) => {
    assertOpenForChanges();
    const changesetId = ulid();
    // Everything up to this call, also earlier calls of the same AI step.
    const requests = inOrder(bufferRef.current);
    // From here on the proposal is what the user reviews: no more changes to it
    // until they decide, also from later calls of this step.
    const statusBefore = statusRef.current;
    statusRef.current = "pending_approval";

    // Create changeset object for database
    const changeset: DbChangeSet = {
      id: changesetId,
      status: 'pending_approval',
      source: 'ai',
      title: meta.title,
      description: meta.description,
      tool_call_id: meta.toolCallId,
      proposed_at: new Date().toISOString(),
    };

    // Convert frontend ChangeRequest format to database format
    // Note: currentData and proposedData are objects in memory, JSON strings in DB
    // Generate fresh IDs at persistence time to avoid conflicts on re-confirmation after rejection
    const dbRequests: DbChangeRequest[] = requests.map(req => ({
      id: ulid(),
      changeset_id: changesetId,
      operation_type: req.operationType,
      entity_type: req.entityType,
      entity_id: req.entityId || undefined,
      current_data: req.currentData ? JSON.stringify(req.currentData) : undefined,
      proposed_data: req.proposedData ? JSON.stringify(req.proposedData) : undefined,
      execution_order: req.executionOrder,
      created_at: new Date().toISOString(),
    }));

    // Persist to database
    const repo = new ChangeSetRepository(db);
    try {
      await repo.create(changeset, dbRequests);
    } catch (error) {
      statusRef.current = statusBefore;
      throw error;
    }

    // Update state
    setCurrentChangeSetId(changesetId);
    setMetadata(meta);
    setStatus("pending_approval");

    return changesetId;
  }, [assertOpenForChanges, setStatus]);

  /**
   * Transition from pending_approval back to building (iterative refinement)
   * Restores the keyed buffer for corrections
   */
  const transitionToBuilding = useCallback(() => {
    console.log('[ChangeSetContext] Transitioning to building (iterative refinement)', {
      previousStatus: statusRef.current,
      bufferSize: bufferRef.current.size
    });
    setStatus("building");
  }, [setStatus]);

  const transitionToExecuting = useCallback(() => setStatus("executing"), [setStatus]);

  /**
   * Transition to approved after successful execution
   */
  const transitionToApproved = useCallback(() => {
    setStatus("approved");
    // Clear buffer after successful approval, unless the proposal has moved on
    setTimeout(() => {
      if (statusRef.current === "approved") clearBuffer();
    }, 1000); // Small delay to allow UI to update
  }, [clearBuffer, setStatus]);

  /**
   * Transition to rejected (complete rejection, not iterative correction)
   */
  const transitionToRejected = useCallback((reason?: string) => {
    setStatus("rejected");
    // Clear buffer after rejection, unless the proposal has moved on
    setTimeout(() => {
      if (statusRef.current === "rejected") clearBuffer();
    }, 1000);
  }, [clearBuffer, setStatus]);

  /**
   * Transition to execution_failed after atomic rollback
   * Keeps buffer intact for AI to analyze and fix
   * BUG-012: Accepts classified error for AI recovery strategies
   */
  const transitionToExecutionFailed = useCallback((error?: ExecutionError) => {
    setStatus("execution_failed");
    if (error) {
      setLastError(error);
    }
    // Transition back to building for AI to fix, unless it already confirmed a fix
    setTimeout(() => {
      if (statusRef.current === "execution_failed") setStatus("building");
    }, 500);
  }, [setStatus]);

  /**
   * Get the keyed buffer as an array sorted by execution order
   */
  const getBufferAsArray = useCallback(() => {
    return inOrder(bufferRef.current);
    // A new function on each change of the rendered buffer, so the card, which
    // memoises on it, shows the change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyedBuffer]);

  return (
    <ChangeSetContext.Provider
      value={{
        status,
        keyedBuffer,
        metadata,
        currentChangeSetId,
        lastError,
        takeDecision,
        isDecided,
        keptChat,
        keepChat,
        addChangeRequest,
        removeChangeRequest,
        resetChangeSet,
        transitionToPendingApproval,
        transitionToBuilding,
        transitionToExecuting,
        transitionToApproved,
        transitionToRejected,
        transitionToExecutionFailed,
        getBufferAsArray,
        getNextExecutionOrder,
      }}
    >
      {children}
    </ChangeSetContext.Provider>
  );
};
