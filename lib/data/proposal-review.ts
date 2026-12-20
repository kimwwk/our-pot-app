/**
 * What the proposal card tells the user before they approve: for each thing the
 * AI wants to add, change or delete, the entry as it is in the phone's own
 * records, what will happen to it, and the same in one sentence for a screen
 * reader. The AI can add, change and delete entries, and add categories; it has
 * no way to change a category, a member or a pot (handleToolCall refuses it).
 */
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import type { ChangeRequest } from "@/lib/ai/types";
import { formatCurrency, formatDayInWords } from "@/lib/utils/format";
import { ledgerIdOfProposal } from "./proposal-ids";
import { AccountRepository } from "./repositories/AccountRepository";
import { CategoryRepository } from "./repositories/CategoryRepository";
import { MemberRepository } from "./repositories/MemberRepository";
import { TransactionRepository } from "./repositories/TransactionRepository";
import { isGone, sameEntry, type EntryNow } from "./same-entry";
import type { Account, Category, Member, Transaction } from "./types";

export interface ReviewedEntry {
    /** The name the activity list shows. */
    name: string;
    /** Its description, when that says something else. */
    about?: string;
    amount: string;
    day: string;
    category: { name: string; icon?: string | null; color?: string | null };
    payer: string;
    /** Who paid and what that means, such as "Paid by Ken · Pot will reimburse". */
    paidBy: string;
    /** A person paid and the pot has not paid them back. */
    owed: boolean;
    /** The pot it is in, when that is not the open one. */
    otherPot?: string;
}

export interface ReviewedChange {
    id: string;
    /** What approving does. "nothing": the entry is already deleted, or already like this. */
    outcome: "add" | "change" | "delete" | "nothing";
    entry?: ReviewedEntry;
    newCategory?: { name: string; icon?: string | null; color?: string | null };
    /** The fields that will be different, each with its old and new value. */
    fields: { label: string; from: string; to: string }[];
    /** What else the user has to know, such as that the entry changed in the meantime. */
    notice?: string;
    /** All of it in one sentence. */
    sentence: string;
}

export interface ProposalReview {
    changes: ReviewedChange[];
    /** The entries to change or delete as they are shown, by id. Approval writes only if they are still the same. */
    shown: Map<string, EntryNow>;
}

const CHANGED_SINCE = "This entry was changed after the AI suggested this. You see it as it is now.";
const ALREADY_DELETED = "This entry is already deleted.";
const NOT_FOUND = "This entry is not in your records.";
const ALREADY_SO = "This entry is already like this.";

/** Reads each id at most once. Deleted categories and members are found too: their entries keep them. */
function reader<T>(read: (id: string) => Promise<T | null>) {
    const found = new Map<string, Promise<T | null>>();
    return (id: string) => {
        if (!found.has(id)) found.set(id, read(id));
        return found.get(id)!;
    };
}

/**
 * @param openPotId the pot that is open; an entry of another pot says which one it is in
 * @param decided the user has already decided. The records have moved on since, by the
 *   approval itself to begin with, so the entries are shown as they were kept with the proposal.
 */
export async function reviewProposal(
    db: SQLiteDBConnection,
    requests: ChangeRequest[],
    openPotId: string,
    { decided = false } = {}
): Promise<ProposalReview> {
    const entries = new TransactionRepository(db);
    const categories = new CategoryRepository(db);
    const members = new MemberRepository(db);
    const pots = new AccountRepository(db);

    /** Categories this proposal adds. They are not in the records yet. */
    const newCategories = new Map<string, Category>();
    for (const { operationType, entityType, proposedData } of requests) {
        if (operationType !== "create" || entityType !== "category") continue;
        const category = proposedData as unknown as Category;
        newCategories.set(category.id, { ...category, name: `${category.name} (new category)` });
    }

    const categoryById = reader<Category>(async (id) => {
        if (newCategories.has(id)) return newCategories.get(id)!;
        const category = await categories.getById(ledgerIdOfProposal(id) ?? id);
        return category?.deleted_at ? { ...category, name: `${category.name} (deleted)` } : category;
    });
    const memberById = reader<Member>((id) => members.getById(id));
    const potById = reader<Account>((id) => pots.getById(id));

    async function describe(entry: Transaction, isNew = false): Promise<ReviewedEntry> {
        const pot = await potById(entry.account_id);
        const category = entry.category_id ? await categoryById(entry.category_id) : null;
        const name = entry.merchant || entry.description;
        const member = await memberById(entry.member_id);
        const payer = !member ? "Unknown person"
            : member.is_kitty ? "The Pot"
            : member.deleted_at ? `${member.name} (no longer in this pot)`
            : member.name;
        const byPerson = entry.type === "EXPENSE" && !member?.is_kitty;
        const owed = byPerson && entry.status === "pending_reimbursement";
        const paidBack = byPerson && entry.status === "reimbursed";
        return {
            name,
            about: entry.description && entry.description !== name ? entry.description : undefined,
            amount: formatCurrency(entry.amount, pot?.currency),
            day: formatDayInWords(entry.date),
            category: category ?? { name: entry.category_id ? "Unknown category" : "No category" },
            payer,
            paidBy: `${payerLabel(entry)} ${payer}` +
                (owed ? (isNew ? " · Pot will reimburse" : " · Not paid back yet") : paidBack ? " · Paid back" : ""),
            owed,
            otherPot: pot && pot.id !== openPotId ? pot.name : undefined,
        };
    }

    const shown = new Map<string, EntryNow>();

    async function review(request: ChangeRequest): Promise<ReviewedChange> {
        const { id, operationType, entityType, proposedData } = request;

        if (entityType === "category") {
            const { name, icon, color } = proposedData as unknown as Category;
            return {
                id, outcome: "add", fields: [], newCategory: { name, icon, color },
                sentence: `Will be added: new category ${name}.`,
            };
        }
        if (operationType === "create") {
            const entry = await describe(proposedData as unknown as Transaction, true);
            return { id, outcome: "add", fields: [], entry, sentence: `Will be added: ${inWords(entry)}.` };
        }

        const proposedOn = request.currentData as unknown as EntryNow;
        const now = decided ? proposedOn : await entries.getById(request.entityId!);
        shown.set(request.entityId!, now);
        if (!now) return { id, outcome: "nothing", fields: [], notice: NOT_FOUND, sentence: `Nothing will change. ${NOT_FOUND}` };

        const entry = await describe(now);
        const words = inWords(entry);
        const nothing = (notice: string): ReviewedChange =>
            ({ id, outcome: "nothing", fields: [], entry, notice, sentence: `Nothing will change: ${words}. ${notice}` });
        if (isGone(now)) return nothing(ALREADY_DELETED);

        const notice = proposedOn && !sameEntry(proposedOn, now) ? CHANGED_SINCE : undefined;
        const ending = notice ? `. ${notice}` : ".";
        if (operationType === "delete") {
            return { id, outcome: "delete", fields: [], entry, notice, sentence: `Will be deleted: ${words}${ending}` };
        }

        const after = { ...now, ...proposedData } as Transaction;
        const fields = changedFields(now, after, entry, await describe(after));
        if (fields.length === 0) return nothing(ALREADY_SO);
        const changes = fields.map(({ label, from, to }) => label.endsWith(" by")
            ? `${label.toLowerCase()} ${to} instead of ${from}`
            : `${label.toLowerCase()} from ${spoken(from)} to ${spoken(to)}`).join(", ");
        return { id, outcome: "change", fields, entry, notice, sentence: `Will be changed: ${words}; ${changes}${ending}` };
    }

    const changes = await Promise.all(requests.map(review));
    return {
        // New categories first: the entries below may be in them.
        changes: [...changes.filter((c) => c.newCategory), ...changes.filter((c) => !c.newCategory)],
        shown,
    };
}

/** "Paid by", or for money put into the pot "Put in by". */
function payerLabel({ type }: Transaction): string {
    return type === "DEPOSIT" ? "Put in by" : "Paid by";
}

function changedFields(now: Transaction, after: Transaction, from: ReviewedEntry, to: ReviewedEntry): ReviewedChange["fields"] {
    const fields: ReviewedChange["fields"] = [];
    if (from.name !== to.name) fields.push({ label: "Name", from: from.name, to: to.name });
    // Most entries have one name, stored twice: do not list the same change twice.
    if (now.description !== after.description && (from.about || to.about)) {
        fields.push({ label: "Description", from: now.description, to: after.description });
    }
    if (from.amount !== to.amount) fields.push({ label: "Amount", from: from.amount, to: to.amount });
    if (from.day !== to.day) fields.push({ label: "Date", from: from.day, to: to.day });
    // The AI may still name a category the user approved earlier by its temp- id.
    const categoryAfter = after.category_id && (ledgerIdOfProposal(after.category_id) ?? after.category_id);
    if (now.category_id !== categoryAfter) fields.push({ label: "Category", from: from.category.name, to: to.category.name });
    if (now.member_id !== after.member_id) fields.push({ label: payerLabel(now), from: from.payer, to: to.payer });
    return fields;
}

/** "Coffee, £4.50, Yesterday 18 Dec, Dining Out, paid by The Pot" */
function inWords({ name, about, amount, day, category, paidBy, otherPot }: ReviewedEntry): string {
    const payer = paidBy.split(" · ").map((part) => part[0].toLowerCase() + part.slice(1)).join(", ");
    return [name, about, amount, spoken(day), category.name, payer, otherPot && `in another pot, ${otherPot}`].filter(Boolean).join(", ");
}

/** A day without its comma, which would split it in two in a list. */
function spoken(value: string): string {
    return value.replace(/^(\p{L}+), (?=\d)/u, "$1 ");
}
