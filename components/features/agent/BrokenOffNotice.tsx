import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import type { UserStep } from "@/lib/ai/agent-chat";
import { cn } from "@/lib/utils";
import { decisionResult } from "./DecisionNotice";

interface BrokenOffNoticeProps {
  /** The request failed. Otherwise the user stopped it. */
  isFailure: boolean;
  lastStep: UserStep | null;
  /** The user's note is in the text field again, so they send it from there. */
  isNoteInField: boolean;
  onSendAgain: () => void;
}

function whatIsKept(lastStep: UserStep, isNoteInField: boolean): string | undefined {
  switch (lastStep.did) {
    case "wrote_note":
      return isNoteInField ? "Your note is back in the text field. Tap Parse to send it again." : "Your note is kept:";
    case "asked_for_changes":
      return "Your message and the suggestion are kept:";
    case "approval_failed":
      return decisionResult(lastStep);
    default:
      return `${decisionResult(lastStep)} The AI had not finished its next suggestion.`;
  }
}

/** The last request ended before the AI was done: says what is kept, and lets the user send it again. */
export function BrokenOffNotice({ isFailure, lastStep, isNoteInField, onSendAgain }: BrokenOffNoticeProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      role="status"
      className={cn("space-y-3 rounded-xl border p-4", isFailure ? "bg-destructive/10 border-destructive/20" : "bg-muted border-border")}
    >
      <p className={cn("text-sm font-medium", isFailure ? "text-destructive" : "text-foreground")}>
        {isFailure ? "The AI could not be reached." : "You stopped the AI."}
      </p>
      {lastStep && (
        <div className="space-y-1 text-sm text-foreground">
          <p>{whatIsKept(lastStep, isNoteInField)}</p>
          {lastStep.words && !isNoteInField && (
            <p className="break-words whitespace-pre-wrap font-medium">“{lastStep.words}”</p>
          )}
        </div>
      )}
      {!isNoteInField && (
        <Button variant="outline" className="w-full h-11 rounded-xl font-bold" onClick={onSendAgain}>
          Send again
        </Button>
      )}
    </motion.div>
  );
}
