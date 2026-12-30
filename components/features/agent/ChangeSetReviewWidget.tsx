"use client";

import { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { useChangeSet } from "@/lib/data/contexts/ChangeSetContext";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { reviewProposal, type ProposalReview } from "@/lib/data/proposal-review";
import { cn, getTodayDateString } from "@/lib/utils";
import { ProposedChange } from "./ProposedChange";

interface ChangeSetReviewWidgetProps {
  /** Called with the entries to change or delete as the card shows them. */
  onApprove: (shown: ProposalReview["shown"]) => void;
  onReject: (feedback?: string) => void;
  /** `nothingLeft`: there was nothing to approve any more. */
  onDiscard: (nothingLeft: boolean) => void;
  onModifyRequest: (message: string) => void;
}

export function ChangeSetReviewWidget({ onApprove, onReject, onDiscard, onModifyRequest }: ChangeSetReviewWidgetProps) {
  const { status, getBufferAsArray, metadata, currentChangeSetId, isDecided } = useChangeSet();
  const { db } = useSQLite();
  const { account } = useAccount();
  const [isExpanded, setIsExpanded] = useState(true);
  const [showModifyInput, setShowModifyInput] = useState(false);
  const [modifyMessage, setModifyMessage] = useState("");
  const [review, setReview] = useState<ProposalReview | null>(null);
  const [failedToRead, setFailedToRead] = useState(false);

  const saving = status === "executing";
  const changes = useMemo(() => getBufferAsArray(), [getBufferAsArray]);

  const openPotId = account?.id;

  // A card left open past midnight: its "Today" has become yesterday.
  const [today, setToday] = useState(getTodayDateString);
  useEffect(() => {
    const timer = setInterval(() => setToday(getTodayDateString()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // What the card shows comes from the phone's own records, not from what the AI says.
  useEffect(() => {
    if (!db || !openPotId) return;
    // The buffer can change again before the records are read: show only the latest.
    let stale = false;
    reviewProposal(db, changes, openPotId, { decided: isDecided(currentChangeSetId) })
      .then((result) => {
        if (stale) return;
        setReview(result);
        setFailedToRead(false);
      })
      .catch((error) => {
        console.error("Failed to read the records for the proposal", error);
        if (!stale) setFailedToRead(true);
      });
    return () => {
      stale = true;
    };
  }, [changes, db, openPotId, currentChangeSetId, isDecided, today]);

  if (changes.length === 0) return null;

  const handleModifySubmit = () => {
    if (modifyMessage.trim()) {
      onModifyRequest(modifyMessage);
      setModifyMessage("");
      setShowModifyInput(false);
    }
  };

  // Each entry is already deleted, or already as the AI wants it.
  const nothingToApprove = !!review && review.changes.every((change) => change.outcome === "nothing");

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl bg-card border border-border shadow-sm overflow-hidden"
    >
      {/* Collapsible Header */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center gap-3 w-full p-4 text-left hover:bg-muted/50 transition-colors"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/20 text-primary">
          <span className="material-symbols-outlined">auto_awesome</span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 break-words font-bold text-foreground text-sm">{metadata?.title || "AI Proposal"}</p>
            <span className="shrink-0 whitespace-nowrap text-[10px] px-2 py-0.5 rounded-md bg-primary text-primary-foreground font-bold">
              {changes.length} {changes.length === 1 ? 'change' : 'changes'}
            </span>
          </div>
          <p className={cn("text-xs text-muted-foreground", saving && "invisible")}>
            {nothingToApprove ? "There is nothing left to approve" : "Review and approve to apply"}
          </p>
        </div>
        <motion.div animate={{ rotate: isExpanded ? 180 : 0 }}>
          <span className="material-symbols-outlined text-muted-foreground">keyboard_arrow_down</span>
        </motion.div>
      </button>

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            {/* Description */}
            {metadata?.description && (
              <div className="px-4 pb-3">
                <div className="rounded-xl bg-muted/50 p-3 border border-border">
                  <p className="break-words text-sm text-foreground leading-relaxed">{metadata.description}</p>
                </div>
              </div>
            )}

            <div className="px-4 pb-3">
              {failedToRead ? (
                <p role="alert" className="text-sm font-medium text-foreground">
                  Couldn&apos;t read your records, so you can&apos;t approve this now. Leave this tab and open it again.
                </p>
              ) : (
                <ul role="list" aria-label="What will happen if you approve" className="space-y-2">
                  {review?.changes.map((change, index) => (
                    <ProposedChange key={change.id} change={change} index={index} />
                  ))}
                </ul>
              )}
            </div>

            {/* Modify input */}
            <AnimatePresence mode="wait">
              {showModifyInput && (
                <motion.div
                  key="modify-input"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="px-4 pb-3"
                >
                  <div className="rounded-xl bg-muted p-3">
                    <textarea
                      value={modifyMessage}
                      onChange={(e) => setModifyMessage(e.target.value)}
                      placeholder="Tell the AI what to change..."
                      className="w-full text-sm bg-transparent resize-none focus:outline-none text-foreground placeholder:text-muted-foreground leading-relaxed"
                      rows={2}
                      autoFocus
                    />
                    <div className="flex justify-end gap-2 mt-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setShowModifyInput(false)}
                        className="rounded-lg"
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={handleModifySubmit}
                        disabled={!modifyMessage.trim() || saving}
                        className="rounded-lg"
                      >
                        Send
                      </Button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Action buttons - Previous structure */}
            <div className="p-4 border-t border-border space-y-2">
              <div className="flex gap-2">
                {nothingToApprove ? (
                  <Button variant="secondary" className="flex-1 h-11 rounded-xl font-bold" onClick={() => onDiscard(true)}>
                    Close
                  </Button>
                ) : review && !failedToRead && (
                  // Only with the entries on screen: nobody can approve what they do not see.
                  <Button
                    className="flex-1 h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
                    disabled={saving}
                    onClick={() => onApprove(review.shown)}
                  >
                    {saving ? "Saving..." : (
                      <>
                        <span className="material-symbols-outlined mr-2 text-sm">check</span>
                        Approve
                      </>
                    )}
                  </Button>
                )}
              </div>

              {/* With very large text Reject goes to a line of its own. */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  variant="ghost"
                  className="flex-1 min-w-min shrink h-auto min-h-9 p-1 whitespace-normal rounded-lg text-muted-foreground text-sm"
                  disabled={saving}
                  onClick={() => setShowModifyInput(true)}
                >
                  <span className="material-symbols-outlined">chat_bubble</span>
                  Request Changes
                </Button>
                {!nothingToApprove && (
                  // Not a bin: under "Will be deleted" that looks like it deletes the entry.
                  <Button
                    variant="ghost"
                    aria-label="Reject this suggestion"
                    className="h-auto min-h-9 p-1 rounded-lg text-muted-foreground text-sm"
                    disabled={saving}
                    onClick={() => onDiscard(false)}
                  >
                    <span className="material-symbols-outlined">close</span>
                    Reject
                  </Button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
