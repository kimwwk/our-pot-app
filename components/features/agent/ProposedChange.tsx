import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { CategoryIcon } from "@/components/common/IconTile";
import type { ReviewedChange, ReviewedEntry } from "@/lib/data/proposal-review";
import { cn } from "@/lib/utils";

/** Readable on a white card too, where the app's own green and amber are too light. */
const GREEN = "text-green-700 dark:text-primary";
const AMBER = "text-amber-700 dark:text-warning";

/** What approving does, in words and an icon as well as a colour. */
const OUTCOMES: Record<ReviewedChange["outcome"], { icon: string; words: string; className: string }> = {
  add: { icon: "add_circle", words: "Will be added", className: GREEN },
  change: { icon: "edit", words: "Will be changed", className: AMBER },
  delete: { icon: "do_not_disturb_on", words: "Will be deleted", className: "text-red-700 dark:text-red-400" },
  nothing: { icon: "info", words: "Nothing will change", className: "text-muted-foreground" },
};

function Entry({ entry, deleted }: { entry: ReviewedEntry; deleted: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <CategoryIcon icon={entry.category.icon} color={entry.category.color} size={36} />
      <div className="min-w-0 flex-1 text-xs text-muted-foreground">
        {/* A long name and a large amount each get a line of their own. */}
        <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-foreground", deleted && "line-through")}>
          <p className="min-w-0 break-words font-semibold">{entry.name}</p>
          <p className="min-w-0 break-words font-bold">{entry.amount}</p>
        </div>
        {entry.about && <p className="break-words text-foreground">{entry.about}</p>}
        <p className="text-foreground">{entry.day}</p>
        <p className="break-words">{entry.category.name}</p>
        <p className={cn("break-words", entry.owed && "font-medium text-amber-700 dark:text-amber-300")}>{entry.paidBy}</p>
        {entry.otherPot && <p className="break-words font-medium text-foreground">In another pot: {entry.otherPot}</p>}
      </div>
    </div>
  );
}

/**
 * One thing the AI wants to do, on the proposal card. A screen reader gets it
 * as one sentence instead of the separate pieces.
 */
export function ProposedChange({ change, index }: { change: ReviewedChange; index: number }) {
  const { outcome, entry, newCategory, fields, notice, sentence } = change;
  const { icon, words, className } = OUTCOMES[outcome];

  return (
    <motion.li
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: index * 0.05 }}
      className="relative bg-muted/30 rounded-xl p-3 border border-border"
    >
      <p className="sr-only">{sentence}</p>
      <div aria-hidden="true" className="space-y-2">
        <p className={cn("flex items-center gap-1.5 text-xs font-bold", className)}>
          <span className="material-symbols-outlined shrink-0" style={{ fontSize: "16px" }}>{icon}</span>
          {words}
        </p>
        {entry && <Entry entry={entry} deleted={outcome === "delete"} />}
        {newCategory && (
          <div className="flex items-center gap-3">
            <CategoryIcon icon={newCategory.icon} color={newCategory.color} size={36} />
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-foreground">{newCategory.name}</p>
              <p className="text-xs text-muted-foreground">New category</p>
            </div>
          </div>
        )}
        {notice && <p className="text-xs font-medium text-foreground">{notice}</p>}
        {fields.length > 0 && (
          <div className="space-y-2 rounded-lg bg-amber-500/10 px-3 py-2">
            {fields.map(({ label, from, to }) => (
              <div key={label}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <p className="min-w-0 break-words text-sm text-muted-foreground line-through">{from}</p>
                  <div className="flex min-w-0 items-start gap-x-2">
                    <ArrowRight size={16} className={cn("mt-1 shrink-0", AMBER)} />
                    <p className="min-w-0 break-words font-bold text-foreground">{to}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </motion.li>
  );
}
