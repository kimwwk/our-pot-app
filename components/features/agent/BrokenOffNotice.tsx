import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import type { UserStep } from "@/lib/ai/agent-chat";
import { cn } from "@/lib/utils";
import { decisionResult } from "./decision-result";

interface BrokenOffNoticeProps {
  /** Why the request failed. None if the user stopped it. */
  error?: Error;
  lastStep: UserStep | null;
  /** The user's note is in the text field again, so they can send it from there. */
  isNoteInField: boolean;
  /** None if there is nothing the AI still has to answer. */
  onSendAgain?: () => void;
}

function whatIsKept(lastStep: UserStep, isNoteInField: boolean): string | undefined {
  switch (lastStep.did) {
    case "wrote_note":
      return isNoteInField ? "Your note is back in the text field." : "Your note is kept:";
    case "asked_for_changes":
      return "Your message and the suggestion are kept:";
    default:
      return decisionResult(lastStep);
  }
}

/** The last request ended before the AI was done: says what is kept, and lets the user send it again. */
export function BrokenOffNotice({ error, lastStep, isNoteInField, onSendAgain }: BrokenOffNoticeProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      role="status"
      className={cn("space-y-3 rounded-xl border p-4", error ? "bg-destructive/10 border-destructive/20" : "bg-muted border-border")}
    >
      <p className={cn("text-sm font-medium break-words", error ? "text-destructive" : "text-foreground")}>
        {error ? `Error: ${error.message}` : "You stopped the AI"}
      </p>
      {lastStep && (
        <div className="space-y-1 text-sm text-foreground">
          <p>{whatIsKept(lastStep, isNoteInField)}</p>
          {lastStep.words && !isNoteInField && (
            <p className="break-words whitespace-pre-wrap font-medium">“{lastStep.words}”</p>
          )}
        </div>
      )}
      {onSendAgain && (
        <Button variant="outline" className="w-full h-11 rounded-xl font-bold" onClick={onSendAgain}>
          Send again
        </Button>
      )}
    </motion.div>
  );
}
