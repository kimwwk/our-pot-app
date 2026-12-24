import { motion } from "framer-motion";
import { CheckCircle2, XCircle } from "lucide-react";
import type { UserStep } from "@/lib/ai/agent-chat";
import { cn } from "@/lib/utils";

const RESULTS: Partial<Record<UserStep["did"], string>> = {
  approved: "The changes you approved are saved.",
  approval_failed: "The changes could not be saved.",
  rejected: "Nothing was saved from the suggestion you rejected.",
  closed: "There was nothing left to approve, so nothing was changed.",
};

/** What the app knows for certain about the user's decision on a card, whatever the AI says or does not say. */
export function decisionResult(lastStep: UserStep | null): string | undefined {
  return lastStep ? RESULTS[lastStep.did] : undefined;
}

/** What became of the user's decision. It stays until the AI has something new, or the user writes the next note. */
export function DecisionNotice({ decision }: { decision: UserStep }) {
  const isSaved = decision.did === "approved";
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      role="status"
      className={cn("flex items-center gap-3 rounded-xl p-4", isSaved ? "bg-green-500/10" : "bg-muted")}
    >
      {isSaved
        ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-500" />
        : <XCircle className="h-4 w-4 shrink-0 text-muted-foreground" />}
      <p className="text-sm font-medium text-foreground">{decisionResult(decision)}</p>
    </motion.div>
  );
}
