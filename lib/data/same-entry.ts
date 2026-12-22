import type { Transaction } from "./types";

/** What the proposal card shows of an entry. */
const SHOWN: (keyof Transaction)[] = [
    "account_id", "type", "amount", "merchant", "description", "category_id", "member_id", "date", "status",
];

/** An entry as it is in the records now; null when it is not there at all. */
export type EntryNow = Transaction | null;

/** Deleted, or not in the records at all. */
export function isGone(entry: EntryNow): boolean {
    return !entry || !!entry.deleted_at;
}

/**
 * Whether the proposal card would show both the same. The card uses it to say
 * that an entry changed after the AI suggested something, and approval to
 * refuse an entry that is no longer what the card showed.
 */
export function sameEntry(a: EntryNow, b: EntryNow): boolean {
    if (isGone(a) || isGone(b)) return isGone(a) && isGone(b);
    return SHOWN.every((column) => (a![column] ?? "") === (b![column] ?? ""));
}
