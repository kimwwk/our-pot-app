import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import type { Account, Member } from "./types";
import { MemberRepository } from "./repositories/MemberRepository";
import { TransactionRepository, type PayerTotal } from "./repositories/TransactionRepository";
import { currencyDecimals, toStoredAmount } from "@/lib/utils/format";

/**
 * Who has paid what into a pot, their equal share of its spending, and the
 * difference, worked out from the ledger as it is (the brief of 2026-12-19,
 * section 4). The mapping from today's rows is in docs/decisions.md.
 *
 * - Paid in: a member's top-ups, plus expenses they paid themselves that are
 *   not marked as paid back.
 * - Share: everything spent, split equally between the pot's members.
 * - Balance: paid in minus share. A plus is what the pot owes them; a minus
 *   is what they owe it.
 *
 * All balances together equal the cash in the pot (`cash`), less any deposit
 * recorded as paid in by the pot itself (`notFromMembers`).
 */
export interface MemberBalance {
    member: Member;
    /** Soft-deleted, but still has entries in the pot. */
    removed: boolean;
    paidIn: number;
    /** The part of `paidIn` they paid from their own pocket. */
    ownPocket: number;
    /** The part of `ownPocket` still waiting to be paid back. */
    toBePaidBack: number;
    share: number;
    /** How much more than the smallest share this one carries, from splitting leftover coins. */
    rounding: number;
    balance: number;
}

export interface PotBalances {
    /** By name, removed members last. */
    members: MemberBalance[];
    /** Every expense, whoever paid it. */
    spent: number;
    /** The smallest share; the others are at most one coin more. */
    share: number;
    /** Top-ups, less what the pot paid for and what it paid back. */
    cash: number;
    /** Deposits recorded as paid in by the pot rather than a member. */
    notFromMembers: number;
    /** Expenses members paid themselves that are not marked as paid back. Home's balance is `cash` minus this. */
    notPaidBack: number;
    /**
     * The part of `notPaidBack` marked completed: nothing says whether the pot
     * paid it back, so it counts as the members' own money.
     */
    markedCompleted: number;
}

const isPot = (member: Member | undefined) => !!member && Number(member.is_kitty) === 1;

/**
 * An amount rounded to what the screen can show. A yen pot can hold fractions
 * of a yen from before it switched to yen: less than half a yen counts as 0,
 * so it never reads "-¥0" or "owes the pot ¥0".
 */
export function shown(amount: number, currency: string): number {
    return toStoredAmount(amount / 100, currency);
}

/** Where leftover coins go: the member added first, then the next. Never changes when a name does. */
function byJoining(a: Member, b: Member): number {
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Split `total` equally between `count` people in whole coins of the
 * currency (whole yen, whole cents). The coins left over go one each to the
 * first people, and anything below a coin (a yen amount saved with decimals
 * before the pot switched to yen) to the first person, so the shares add up
 * to `total` exactly.
 */
export function splitEqually(total: number, count: number, currency: string): number[] {
    if (count === 0) return [];
    const coin = 10 ** (2 - currencyDecimals(currency));
    const coins = Math.floor(total / coin);
    const belowACoin = total - coins * coin;
    const each = Math.floor(coins / count);
    const leftover = coins - each * count;
    return Array.from({ length: count }, (_, i) =>
        (each + (i < leftover ? 1 : 0)) * coin + (i === 0 ? belowACoin : 0)
    );
}

/**
 * The pot's balances from its live members and its live transactions summed
 * by payer, type and status. `members` must include removed ones, so their
 * entries can be named.
 */
export function computePotBalances(members: Member[], totals: PayerTotal[], currency: string): PotBalances {
    const memberById = new Map(members.map((m) => [m.id, m]));
    const people = new Map<string, { member: Member; paidIn: number; ownPocket: number; toBePaidBack: number }>();
    const person = (member: Member) => {
        let entry = people.get(member.id);
        if (!entry) {
            entry = { member, paidIn: 0, ownPocket: 0, toBePaidBack: 0 };
            people.set(member.id, entry);
        }
        return entry;
    };

    // Every live member shares the spending, whether or not they have entries.
    for (const member of members) {
        if (!isPot(member) && !member.deleted_at) person(member);
    }

    let spent = 0;
    let cash = 0;
    let notFromMembers = 0;
    let notPaidBack = 0;
    let markedCompleted = 0;

    for (const row of totals) {
        const total = Number(row.total);
        // A payer missing from the pot's members still paid: keep the money in the sums.
        const payer = memberById.get(row.member_id) ?? unknownMember(row.member_id);

        if (row.type === "DEPOSIT") {
            cash += total;
            if (isPot(payer)) notFromMembers += total;
            else person(payer).paidIn += total;
        } else if (row.type === "EXPENSE") {
            spent += total;
            if (isPot(payer)) {
                cash -= total;
                continue;
            }
            // Whoever paid is in the split, also a removed member who was paid back.
            const entry = person(payer);
            if (row.status === "reimbursed") {
                // Paid from their pocket, then paid back by the pot: the cash left the pot.
                cash -= total;
            } else {
                // Waiting to be reimbursed, or marked completed: counts as their own money.
                entry.paidIn += total;
                entry.ownPocket += total;
                notPaidBack += total;
                if (row.status === "completed") markedCompleted += total;
                if (row.status === "pending_reimbursement") entry.toBePaidBack += total;
            }
        }
    }

    const joined = [...people.values()].sort((a, b) => byJoining(a.member, b.member));
    const shares = splitEqually(spent, joined.length, currency);
    const smallest = shares.length > 0 ? Math.min(...shares) : 0;

    const balances: MemberBalance[] = joined.map((entry, i) => ({
        member: entry.member,
        removed: !!entry.member.deleted_at,
        paidIn: entry.paidIn,
        ownPocket: entry.ownPocket,
        toBePaidBack: entry.toBePaidBack,
        share: shares[i],
        rounding: shares[i] - smallest,
        balance: entry.paidIn - shares[i],
    }));
    balances.sort((a, b) =>
        Number(a.removed) - Number(b.removed) || a.member.name.localeCompare(b.member.name)
    );

    return { members: balances, spent, share: smallest, cash, notFromMembers, notPaidBack, markedCompleted };
}

function unknownMember(id: string): Member {
    return {
        id,
        account_id: "",
        name: "Unknown member",
        role: "member",
        is_kitty: 0,
        position: 0,
        created_at: "",
        updated_at: "",
        deleted_at: "unknown",
    };
}

/** The current pot's balances, read from the database. */
export async function loadPotBalances(db: SQLiteDBConnection, account: Pick<Account, "id" | "currency">): Promise<PotBalances> {
    const members = await new MemberRepository(db).getAllByAccountIncludingRemoved(account.id);
    const totals = await new TransactionRepository(db).getTotalsByPayer(account.id, account.currency);
    return computePotBalances(members, totals, account.currency);
}
