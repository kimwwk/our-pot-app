"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { useChat } from "@ai-sdk/react";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { useChangeSet } from "@/lib/data/contexts/ChangeSetContext";
import { AgentChat } from "@/lib/ai/agent-chat";
import { ChangeSetRepository } from "@/lib/data/repositories/ChangeSetRepository";
import type { EntryNow } from "@/lib/data/same-entry";
import { buildContextAfterDecision, buildErrorContext } from "@/lib/ai/prompts";
import { gaveUpAfterToolErrors } from "@/lib/ai/tool-error-rounds";
import { ChangeSetReviewWidget } from "./ChangeSetReviewWidget";
import { AgentStateIndicator, deriveAgentState } from "./AgentStateIndicator";
import { BrokenOffNotice } from "./BrokenOffNotice";
import { DecisionNotice } from "./DecisionNotice";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type AgentMode = "direct" | "chat" | "budget" | "insights" | "scan";

const modes: { id: AgentMode; label: string; icon: string; enabled: boolean }[] = [
  { id: "direct", label: "Direct Entry", icon: "edit_note", enabled: true },
  { id: "chat", label: "Chat", icon: "forum", enabled: true }, // UI placeholder enabled
  { id: "budget", label: "Budget", icon: "pie_chart", enabled: false },
  { id: "insights", label: "Insights", icon: "analytics", enabled: false },
  { id: "scan", label: "Scan", icon: "document_scanner", enabled: false },
];

const trySayingSuggestions = [
  "Coffee and taxi €25 each",
  "Groceries €45, beer €12"
];

export function AgentTab() {
  const { db, isInitialized } = useSQLite();
  const { account, accounts, isLoading, reloadAccount } = useAccount();
  const changeSetContext = useChangeSet();

  // Each visit to the tab is a new conversation, unless the last one is unfinished.
  const { keptChat, keepChat } = changeSetContext;
  const [agentChat] = useState(() => {
    const last = keptChat();
    return last?.isUnfinished(changeSetContext.status) ? last : new AgentChat();
  });
  useEffect(() => {
    agentChat.update({ db, pots: accounts, openPotId: account?.id, changeSet: changeSetContext });
  }, [agentChat, db, accounts, account?.id, changeSetContext]);
  useEffect(() => keepChat(agentChat), [agentChat, keepChat]);
  const { messages, status } = useChat({ chat: agentChat.chat });

  const [activeMode, setActiveMode] = useState<AgentMode>("direct");
  const [inputValue, setInputValue] = useState("");
  const [lastSubmittedInput, setLastSubmittedInput] = useState("");

  // A note the AI has not begun to answer, because the user stopped it or the
  // request failed, goes back to the text field.
  const unansweredNote = agentChat.unansweredNote();
  const [noteInField, setNoteInField] = useState<string | null>(null);
  if (unansweredNote !== noteInField) {
    setNoteInField(unansweredNote);
    if (unansweredNote !== null) setInputValue(unansweredNote);
  }

  const handleModeChange = (mode: AgentMode) => {
    const modeConfig = modes.find(m => m.id === mode);
    if (modeConfig && !modeConfig.enabled) {
      toast.info(`${modeConfig.label} coming soon!`);
      return;
    }
    setActiveMode(mode);
  };

  const handleSubmit = () => {
    if (!inputValue.trim()) return;
    agentChat.sendNote(inputValue, () => {
      setLastSubmittedInput(inputValue); // Save for "Original Note" display
      setInputValue("");
    });
  };

  const handleClear = () => {
    setInputValue("");
  };

  /** `shown`: the entries to change or delete, as the card showed them. */
  const handleApprove = async (shown: ReadonlyMap<string, EntryNow>) => {
    const changeSetId = changeSetContext.currentChangeSetId;
    if (!db || !changeSetId || !changeSetContext.takeDecision(changeSetId)) return;

    changeSetContext.transitionToExecuting();
    try {
      const result = await new ChangeSetRepository(db).applyChangeSet(changeSetId, shown);

      if (result.success) {
        changeSetContext.transitionToApproved();
        // Home and the pot list show the account's balance. Not awaited: the
        // changes are saved whether or not this works.
        reloadAccount().catch((err) => console.error("Failed to reload the account", err));
        agentChat.answer({ did: "approved" }, {
          success: true,
          message: buildContextAfterDecision({
            status: "approved",
            results: {
              summary: result.skipped
                ? `These transactions were already deleted, so their changes did nothing: ${result.skipped.join(", ")}`
                : "All changes applied successfully",
            },
          }),
        });
      } else {
        changeSetContext.transitionToExecutionFailed(result.error);
        agentChat.answer({ did: "approval_failed" }, { success: false, error: buildErrorContext(result.error) });
      }
    } catch {
      changeSetContext.transitionToExecutionFailed();
      agentChat.answer({ did: "approval_failed" }, { success: false, error: "An unexpected error occurred. Please try again." });
    }
  };

  /** Keeps with the proposal that the user did not approve it, and what they asked for instead. */
  const saveRejection = (changeSetId: string | null, reason?: string) => {
    if (!db || !changeSetId) return;
    // Not awaited: the AI is told whether or not this works.
    new ChangeSetRepository(db).reject(changeSetId, reason)
      .catch((err) => console.error("Failed to save the rejection", err));
  };

  const handleReject = (feedback?: string) => {
    const changeSetId = changeSetContext.currentChangeSetId;
    if (!changeSetContext.takeDecision(changeSetId)) return;

    saveRejection(changeSetId, feedback);
    changeSetContext.transitionToBuilding();
    agentChat.answer({ did: "asked_for_changes", words: feedback }, {
      success: false,
      feedback: buildContextAfterDecision({
        status: "rejected_with_feedback",
        feedback: feedback || "User requested changes",
      }),
    });
  };

  /** `nothingLeft`: the card had nothing to approve any more, and the user closed it. */
  const handleDiscard = (nothingLeft: boolean) => {
    const changeSetId = changeSetContext.currentChangeSetId;
    if (!changeSetContext.takeDecision(changeSetId)) return;

    saveRejection(changeSetId);
    changeSetContext.transitionToRejected();
    agentChat.answer({ did: nothingLeft ? "closed" : "rejected" }, nothingLeft
      ? { success: false, message: buildContextAfterDecision({ status: "nothing_left" }) }
      : { success: false, rejected: true, message: buildContextAfterDecision({ status: "rejected_completely" }) });
  };

  // The AI still answers a decision, but that is nothing to wait for or to stop.
  const decision = agentChat.decision(changeSetContext.status);
  const isProcessing = !decision && (status === "submitted" || status === "streaming");
  // On the card: waiting for the user, or being saved.
  const isOnCard = changeSetContext.status === "pending_approval" || changeSetContext.status === "executing";
  // With a card on screen nothing is lost: the user can decide on it.
  const brokeOff = agentChat.brokeOff() && !isOnCard && !decision;
  // Not after a decision: what the user decided on was drafted, and the tab says what became of it.
  const gaveUp = status === "ready" && !brokeOff && !agentChat.isDecided() && gaveUpAfterToolErrors(messages);

  if (!isInitialized || !account) {
    return (
      <div className="flex items-center justify-center py-12">
        <p className="text-sm text-muted-foreground">Initializing...</p>
      </div>
    );
  }

  // Not seen while another pot is opening, or in Chat, which does not say it.
  const lastStep = agentChat.lastStepIn(account.id, activeMode === "direct" && !isLoading);
  const approvalFailed = lastStep?.did === "approval_failed";
  // The proposal keeps the error of an approval that failed, also when the user has gone on to something else.
  const lastError = approvalFailed ? changeSetContext.lastError : null;
  const agentState = deriveAgentState({
    chatStatus: status as "submitted" | "streaming" | "ready" | "error",
    changeSetStatus: changeSetContext.status,
    lastError,
  });

  // An approval that failed is always said: here if AgentStateIndicator and BrokenOffNotice, which also say it, do not show.
  const failedApproval = approvalFailed && !brokeOff && (gaveUp || agentState === "idle") ? lastStep : null;
  const notice = decision ?? failedApproval;

  return (
    <div className="space-y-5 pt-4">
      {/* Mode Switcher - added py-1 to prevent ring cutoff */}
      <div className="overflow-x-auto no-scrollbar -mx-6 px-6 py-1">
        <div className="flex items-start gap-4 w-max">
          {modes.map((mode) => (
            <button
              key={mode.id}
              onClick={() => handleModeChange(mode.id)}
              className={cn(
                "flex flex-col items-center gap-2 group min-w-[64px] transition-all",
                activeMode === mode.id ? "" : "opacity-60 hover:opacity-100"
              )}
            >
              <div
                className={cn(
                  "w-14 h-14 rounded-2xl flex items-center justify-center transition-all",
                  activeMode === mode.id
                    ? "bg-primary text-primary-foreground shadow-lg shadow-primary/20 ring-2 ring-primary ring-offset-2 ring-offset-background"
                    : "bg-card border border-border text-muted-foreground group-hover:bg-muted"
                )}
              >
                <span className="material-symbols-outlined" style={{ fontSize: "28px" }}>
                  {mode.icon}
                </span>
              </div>
              <span
                className={cn(
                  "text-[11px]",
                  activeMode === mode.id
                    ? "font-bold text-foreground"
                    : "font-medium text-muted-foreground"
                )}
              >
                {mode.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Chat Mode UI Placeholder */}
      {activeMode === "chat" && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col h-[60vh] bg-card rounded-2xl border border-border overflow-hidden"
        >
          {/* Chat Header */}
          <div className="px-4 py-3 border-b border-border flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-emerald-700 flex items-center justify-center shadow-lg shadow-primary/20">
              <span className="material-symbols-outlined text-primary-foreground text-sm">smart_toy</span>
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">AI Assistant</p>
              <p className="text-[10px] text-primary flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                Online
              </p>
            </div>
          </div>

          {/* Chat Messages Area */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Welcome Message */}
            <div className="flex items-end gap-3">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-emerald-700 flex items-center justify-center shadow-lg shadow-primary/20 shrink-0">
                <span className="material-symbols-outlined text-primary-foreground text-sm">smart_toy</span>
              </div>
              <div className="bg-muted/50 rounded-2xl rounded-bl-sm p-4 max-w-[85%]">
                <p className="text-sm text-foreground">
                  Hi! I&apos;m ready to help you log expenses. Just tell me what you spent and I&apos;ll organize it for you.
                </p>
              </div>
            </div>

            {/* Coming Soon Overlay */}
            <div className="flex items-center justify-center py-8">
              <div className="bg-muted/80 backdrop-blur-sm rounded-2xl px-6 py-4 text-center">
                <span className="material-symbols-outlined text-muted-foreground text-2xl mb-2">chat</span>
                <p className="text-sm font-bold text-foreground">Chat Mode Coming Soon</p>
                <p className="text-xs text-muted-foreground mt-1">Full conversational AI for expense tracking</p>
              </div>
            </div>
          </div>

          {/* Chat Input */}
          <div className="p-3 border-t border-border bg-card">
            <div className="flex items-center gap-2 bg-muted/50 rounded-full px-4 py-2">
              <input
                type="text"
                placeholder="Type a message..."
                disabled
                className="flex-1 bg-transparent border-0 text-sm text-foreground placeholder-muted-foreground focus:ring-0 disabled:opacity-50"
              />
              <button
                disabled
                className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center text-primary opacity-50"
              >
                <span className="material-symbols-outlined text-sm">send</span>
              </button>
            </div>
          </div>
        </motion.div>
      )}

      {/* Direct Entry Mode */}
      {activeMode === "direct" && (
        <>
          {/* Collapsed Original Note (when pending approval) */}
          {isOnCard && lastSubmittedInput && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-3 bg-card px-4 py-3 rounded-xl border border-border"
            >
              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-primary text-sm">chat_bubble</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider mb-0.5">Original Note</p>
                <p className="text-sm text-foreground truncate font-medium">&quot;{lastSubmittedInput}&quot;</p>
              </div>
              <button
                onClick={() => {
                  setInputValue(lastSubmittedInput);
                }}
                className="text-primary text-xs font-bold px-2 py-1 hover:bg-primary/10 rounded transition-colors shrink-0"
              >
                Edit
              </button>
            </motion.div>
          )}

          {/* Smart Input Card (expanded when not pending approval) */}
          {!isOnCard && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-card rounded-2xl p-5 shadow-sm border border-border relative group focus-within:ring-2 focus-within:ring-primary/20 transition-all"
            >
              <div className="flex justify-between items-center mb-3">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-sm">auto_awesome</span>
                  Smart Input
                </label>
                {inputValue && (
                  <button
                    onClick={handleClear}
                    className="text-[10px] font-bold text-muted-foreground hover:text-primary transition-colors bg-muted px-2 py-1 rounded cursor-pointer"
                  >
                    CLEAR
                  </button>
                )}
              </div>

              <textarea
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                className="w-full bg-transparent border-0 p-0 text-base leading-relaxed text-foreground focus:ring-0 resize-none h-24 placeholder-muted-foreground/50 font-medium"
                placeholder="Paste notes, dictation, or messy lists here..."
                disabled={isProcessing}
              />

              {/* Quick Examples - inside the card when empty */}
              {!inputValue && (
                <div className="flex flex-wrap gap-2 mb-3">
                  {trySayingSuggestions.map((suggestion, index) => (
                    <button
                      key={index}
                      onClick={() => setInputValue(suggestion)}
                      className="px-3 py-1.5 bg-primary/10 hover:bg-primary/20 border border-primary/20 rounded-full text-xs text-primary hover:text-primary transition-colors"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between pt-3 border-t border-border">
                <button
                  onClick={() => toast.info("Dictation coming soon!")}
                  className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-primary transition-colors p-2 -ml-2 rounded-lg hover:bg-muted"
                >
                  <span className="material-symbols-outlined text-lg">mic</span>
                  Dictate
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={!inputValue.trim() || isProcessing}
                  className="h-10 pl-3 pr-4 rounded-xl bg-foreground text-background text-xs font-bold flex items-center gap-2 shadow-xl hover:scale-105 active:scale-95 transition-all disabled:opacity-50 disabled:hover:scale-100"
                >
                  <span className="material-symbols-outlined text-primary" style={{ fontSize: "18px" }}>
                    auto_awesome
                  </span>
                  Parse
                </button>
              </div>
            </motion.div>
          )}

      {notice && <DecisionNotice decision={notice} />}

      {/* Agent State Indicator */}
      {!decision && !gaveUp && !brokeOff && (
        <AgentStateIndicator
          chatStatus={status as "submitted" | "streaming" | "ready" | "error"}
          changeSetStatus={changeSetContext.status}
          lastError={lastError}
          lastStep={lastStep}
        />
      )}

      {/* A request can hang for as long as the connection does */}
      {isProcessing && (
        <Button variant="outline" className="w-full h-11 rounded-xl font-bold" onClick={() => agentChat.stop()}>
          Stop
        </Button>
      )}

      {/* The AI's tool calls kept failing and the app stopped resending */}
      {gaveUp && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          role="status"
          className="rounded-xl bg-destructive/10 border border-destructive/20 p-4"
        >
          <p className="text-sm text-destructive font-medium">
            Couldn&apos;t draft that, try rephrasing
          </p>
        </motion.div>
      )}

      {/* The user stopped the AI, or a request to it failed */}
      {brokeOff && (
        <BrokenOffNotice
          isFailure={status === "error"}
          lastStep={lastStep}
          isNoteInField={unansweredNote !== null}
          onSendAgain={() => agentChat.sendAgain()}
        />
      )}

      {/* ChangeSet Review */}
      {isOnCard && !isProcessing && (
        <ChangeSetReviewWidget
          onApprove={handleApprove}
          onReject={handleReject}
          onDiscard={handleDiscard}
          onModifyRequest={handleReject}
        />
      )}

      {/* Simple empty state hint */}
      {agentState === "idle" && !notice && !gaveUp && !brokeOff && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex items-center justify-center gap-2 py-4 text-center"
        >
          <span className="material-symbols-outlined text-muted-foreground/50" style={{ fontSize: "20px" }}>
            info
          </span>
          <p className="text-sm text-muted-foreground/70">
            Parsed entries will appear here for review
          </p>
        </motion.div>
      )}
        </>
      )}
    </div>
  );
}
