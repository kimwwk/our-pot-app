import type { Member, Transaction } from "./types";

/**
 * The status a new expense starts with, decided by who paid it.
 *
 * Paid from the pot: `completed`. Paid by a person: `pending_reimbursement`
 * ("Pot will reimburse"), which counts as owed to them until someone taps
 * Reimburse. Hand entry and approved AI proposals both use this, so the same
 * expense ends up the same whichever way it was entered.
 */
export function statusForNewExpense(payer: Pick<Member, "is_kitty"> | null): Transaction["status"] {
    return payer?.is_kitty ? "completed" : "pending_reimbursement";
}
