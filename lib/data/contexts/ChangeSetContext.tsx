"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import { ulid } from "ulid";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { ChangeSetRepository } from "../repositories/ChangeSetRepository";
import type { ChangeSet as DbChangeSet, ChangeRequest as DbChangeRequest } from "../types";
import type { ChangeRequest, ChangeSetStatus, ChangeSetMetadata, ExecutionError } from "@/lib/ai/types";
import { mergeChangeRequest } from "@/lib/ai/transformation";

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

  // Actions
  addChangeRequest: (key: string, request: Omit<ChangeRequest, "id" | "createdAt" | "executionOrder" | "changesetId">) => void;
  removeChangeRequest: (key: string) => void;
  clearBuffer: () => void;
  transitionToPendingApproval: (metadata: ChangeSetMetadata, db: SQLiteDBConnection) => Promise<string>; // Returns changeset ID
  transitionToBuilding: () => void;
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
  addChangeRequest: () => {},
  removeChangeRequest: () => {},
  clearBuffer: () => {},
  transitionToPendingApproval: async () => "",
  transitionToBuilding: () => {},
  transitionToApproved: () => {},
  transitionToRejected: () => {},
  transitionToExecutionFailed: () => {},
  getBufferAsArray: () => [],
  getNextExecutionOrder: () => 0,
});

export const useChangeSet = () => useContext(ChangeSetContext);

export const ChangeSetProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<ChangeSetStatus>("idle");
  const [keyedBuffer, setKeyedBuffer] = useState<Map<string, ChangeRequest>>(new Map());
  const [metadata, setMetadata] = useState<ChangeSetMetadata | null>(null);
  const [currentChangeSetId, setCurrentChangeSetId] = useState<string | null>(null);
  const [lastError, setLastError] = useState<ExecutionError | null>(null); // BUG-012

  /**
   * Get next execution order (current value, doesn't increment)
   */
  const getNextExecutionOrder = useCallback(() => {
    return Math.max(-1, ...Array.from(keyedBuffer.values(), (r) => r.executionOrder)) + 1;
  }, [keyedBuffer]);

  /**
   * Add or update a change request in the keyed buffer (upsert semantics)
   * Key format: "entityType:entityId"
   */
  const addChangeRequest = useCallback((key: string, request: Omit<ChangeRequest, "id" | "createdAt" | "executionOrder" | "changesetId">) => {
    // Worked out from `prev`, not from this render: the AI may make several
    // calls in one step before React renders, and each must see the ones before.
    setKeyedBuffer((prev) => {
      const existingRequest = prev.get(key);
      const merged = mergeChangeRequest(existingRequest, request);
      if (!merged) return prev;

      // For updates, preserve execution order; for new entries, assign next order
      const executionOrder = existingRequest
        ? existingRequest.executionOrder
        : Math.max(-1, ...Array.from(prev.values(), (r) => r.executionOrder)) + 1;

      const newBuffer = new Map(prev);
      newBuffer.set(key, {
        id: ulid(),
        createdAt: new Date().toISOString(),
        executionOrder,
        ...merged,
      });
      return newBuffer;
    });

    // Auto-transition to building if currently idle
    if (status === "idle") {
      setStatus("building");
    }
  }, [status]);

  /**
   * Remove a change request from the keyed buffer (DISCARD action)
   */
  const removeChangeRequest = useCallback((key: string) => {
    setKeyedBuffer((prev) => {
      const newBuffer = new Map(prev);
      newBuffer.delete(key);
      return newBuffer;
    });
  }, []);

  /**
   * Clear the entire keyed buffer and reset to idle
   */
  const clearBuffer = useCallback(() => {
    setKeyedBuffer(new Map());
    setMetadata(null);
    setCurrentChangeSetId(null);
    setLastError(null); // BUG-012: Clear error on reset
    setStatus("idle");
  }, []);

  /**
   * Transition from building to pending_approval
   * Snapshots the keyed buffer, persists to database, and prepares for user review
   */
  const transitionToPendingApproval = useCallback(async (meta: ChangeSetMetadata, db: SQLiteDBConnection) => {
    const changesetId = ulid();
    const requests = Array.from(keyedBuffer.values()).sort((a, b) => a.executionOrder - b.executionOrder);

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
    await repo.create(changeset, dbRequests);

    // Update state
    setCurrentChangeSetId(changesetId);
    setMetadata(meta);
    setStatus("pending_approval");

    return changesetId;
  }, [keyedBuffer]);

  /**
   * Transition from pending_approval back to building (iterative refinement)
   * Restores the keyed buffer for corrections
   */
  const transitionToBuilding = useCallback(() => {
    console.log('[ChangeSetContext] Transitioning to building (iterative refinement)', {
      previousStatus: status,
      bufferSize: keyedBuffer.size
    });
    setStatus("building");
  }, [status, keyedBuffer]);

  /**
   * Transition to approved after successful execution
   */
  const transitionToApproved = useCallback(() => {
    setStatus("approved");
    // Clear buffer after successful approval
    setTimeout(() => {
      clearBuffer();
    }, 1000); // Small delay to allow UI to update
  }, [clearBuffer]);

  /**
   * Transition to rejected (complete rejection, not iterative correction)
   */
  const transitionToRejected = useCallback((reason?: string) => {
    setStatus("rejected");
    // Clear buffer after rejection
    setTimeout(() => {
      clearBuffer();
    }, 1000);
  }, [clearBuffer]);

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
    // Transition back to building for AI to fix
    setTimeout(() => {
      setStatus("building");
    }, 500);
  }, []);

  /**
   * Get the keyed buffer as an array sorted by execution order
   */
  const getBufferAsArray = useCallback(() => {
    return Array.from(keyedBuffer.values()).sort((a, b) => a.executionOrder - b.executionOrder);
  }, [keyedBuffer]);

  return (
    <ChangeSetContext.Provider
      value={{
        status,
        keyedBuffer,
        metadata,
        currentChangeSetId,
        lastError,
        addChangeRequest,
        removeChangeRequest,
        clearBuffer,
        transitionToPendingApproval,
        transitionToBuilding,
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
