import { shown, type MemberBalance } from "@/lib/data/member-balances";
import { formatCurrency } from "@/lib/utils/format";
import { cn } from "@/lib/utils";

type Standing = Pick<MemberBalance, "balance" | "paidIn">;

/** Readable on a white card too, where the app's own green and amber are too light. */
export const GREEN = "text-green-700 dark:text-primary";
export const AMBER = "text-amber-700 dark:text-warning";

/** An amount as the screen shows it: never "-¥0". */
export function money(amount: number, currency: string): string {
    return formatCurrency(shown(amount, currency), currency);
}

/** An amount inside a sentence, kept on one line unless it is wider than its box. */
export function Amount({ children }: { children: string }) {
    return <span className="inline-block max-w-full break-words">{children}</span>;
}

/**
 * The one thing to know about a person in a pot: how much they have left, or
 * how much they need to put in. Home and the Members tab both show this line,
 * so they always use the same words.
 */
export function MemberLeft({ entry, currency, className }: { entry: Standing; currency: string; className?: string }) {
    const left = shown(entry.balance, currency);
    const amount = <Amount>{formatCurrency(Math.abs(left), currency)}</Amount>;

    return (
        <p className={cn("font-bold", left > 0 ? GREEN : left < 0 ? AMBER : "text-foreground", className)}>
            {left > 0 ? <>{amount} left</>
                : left < 0 ? <>Needs to put in {amount}</>
                : shown(entry.paidIn, currency) === 0 ? "Nothing put in yet"
                : <>{amount} left, nothing to put in</>}
        </p>
    );
}

/** A person's card as one sentence, for screen readers. */
export function memberSentence({ member, removed, balance, paidIn, share }: MemberBalance, currency: string): string {
    const who = removed ? `${member.name}, no longer in this pot,` : member.name;
    const left = shown(balance, currency);
    const amount = formatCurrency(Math.abs(left), currency);
    if (left === 0 && shown(paidIn, currency) === 0) return `${who} has put in nothing yet.`;
    const standing = left > 0 ? `has ${amount} left`
        : left < 0 ? `needs to put in ${amount}`
        : `has ${amount} left and nothing to put in`;
    return `${who} ${standing}: put in ${money(paidIn, currency)}, used ${money(share, currency)}.`;
}
