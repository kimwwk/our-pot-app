/**
 * @jest-environment jsdom
 */
/**
 * The numbers of the Members block on Home: what each member has paid in, their
 * equal share of the spending and their balance, worked out from the ledger as
 * it is today.
 *
 * Runs the block's data code (loadPotBalances, the repositories and
 * useMemberBalances) against a real SQLite database with the app's schema, so
 * the rows are the ones the screens write and the pot balance comes from the
 * real triggers. Every test also checks the brief's rule: all balances
 * together equal the cash in the pot, and the cash less what members paid
 * themselves and is not marked as paid back is the balance Home shows.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { createPot } from '@/lib/data/actions/createPot';
import { loadPotBalances, splitEqually, type PotBalances } from '@/lib/data/member-balances';
import { useMemberBalances } from '@/lib/data/hooks/useMemberBalances';
import { formatCurrency } from '@/lib/utils/format';
import type { Account, Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
const mockAppContext: { db: unknown; account: Account | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({
    useSQLite: () => ({ db: mockAppContext.db, isInitialized: true, error: null }),
}));
jest.mock('@/lib/data/contexts/AccountContext', () => ({
    useAccount: () => ({ account: mockAppContext.account }),
}));

/** Amounts are stored in hundredths of the main unit: ¥1,500 is 150000. */
const yen = (amount: number) => amount * 100;

let db: NodeSQLiteConnection;
let transactions: TransactionRepository;
let members: MemberRepository;
let accounts: AccountRepository;
let potId: string;
let kittyId: string;
let counter = 0;

beforeEach(async () => {
    silenceAppLogs();
    usePlatform('android');
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    transactions = new TransactionRepository(db.asPlugin);
    members = new MemberRepository(db.asPlugin);
    accounts = new AccountRepository(db.asPlugin);
    ({ accountId: potId, kittyId } = await createPot(db.asPlugin, { name: 'Home pot', emoji: '🏠', currency: 'JPY' }));
});

/** A member as Manage Members adds one; `joined` orders who gets leftover yen. */
async function addMember(name: string, joined: string, accountId = potId): Promise<string> {
    const id = `member-${name.toLowerCase()}-${accountId.slice(-4)}`;
    await members.create({
        id, account_id: accountId, name, role: 'member', is_kitty: 0,
        created_at: `${joined}T09:00:00.000Z`, updated_at: `${joined}T09:00:00.000Z`,
    });
    return id;
}

/** A row as the Add Expense and Add Funds screens write it. */
async function add(memberId: string, type: Transaction['type'], amount: number, status: Transaction['status'], overrides: Partial<Transaction> = {}) {
    counter += 1;
    const row: Transaction = {
        id: `tx-${counter}`, account_id: potId, member_id: memberId, type, amount,
        merchant: 'Shop', description: 'Shop', date: '2026-11-02', status,
        created_at: '2026-11-02T12:00:00.000Z', updated_at: '2026-11-02T12:00:00.000Z',
        ...overrides,
    };
    await transactions.create(row);
    return row.id;
}
const topUp = (memberId: string, amount: number) => add(memberId, 'DEPOSIT', amount, 'completed');
const potPaid = (amount: number) => add(kittyId, 'EXPENSE', amount, 'completed');
/** "I paid": hand entry and approved AI proposals set it waiting to be reimbursed. */
const paidThemselves = (memberId: string, amount: number) => add(memberId, 'EXPENSE', amount, 'pending_reimbursement');

async function load(accountId = potId): Promise<PotBalances> {
    const pot = (await accounts.getById(accountId))!;
    return loadPotBalances(db.asPlugin, pot);
}

function byName(balances: PotBalances) {
    return Object.fromEntries(balances.members.map((m) => [m.member.name, {
        paidIn: m.paidIn, ownPocket: m.ownPocket, share: m.share, balance: m.balance,
    }]));
}

/** The brief's check, and how the numbers meet Home's balance (kept by the triggers). */
async function expectBalancesAddUp(balances: PotBalances, accountId = potId) {
    const together = balances.members.reduce((sum, m) => sum + m.balance, 0);
    expect(together + balances.notFromMembers).toBe(balances.cash);
    expect(balances.members.reduce((sum, m) => sum + m.share, 0)).toBe(balances.members.length ? balances.spent : 0);
    const home = (await accounts.getById(accountId))!.balance;
    expect(balances.cash - balances.notPaidBack).toBe(home);
}

describe('a yen pot kept by three people', () => {
    it('shows each member paid in, share and balance, adding up to the cash in the pot', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        const ken = await addMember('Ken', '2026-01-02');
        const jo = await addMember('Jo', '2026-01-03');
        await topUp(mina, yen(120_000));
        await topUp(ken, yen(90_000));
        await topUp(jo, yen(60_000));
        await paidThemselves(mina, yen(8_400));
        await paidThemselves(ken, yen(23_600));
        await paidThemselves(jo, yen(4_000));
        await potPaid(yen(216_000));

        const balances = await load();

        expect(balances.spent).toBe(yen(252_000));
        expect(balances.share).toBe(yen(84_000));
        expect(balances.cash).toBe(yen(54_000));
        expect(byName(balances)).toEqual({
            Jo: { paidIn: yen(64_000), ownPocket: yen(4_000), share: yen(84_000), balance: yen(-20_000) },
            Ken: { paidIn: yen(113_600), ownPocket: yen(23_600), share: yen(84_000), balance: yen(29_600) },
            Mina: { paidIn: yen(128_400), ownPocket: yen(8_400), share: yen(84_000), balance: yen(44_400) },
        });
        expect(balances.members.map((m) => m.member.name)).toEqual(['Jo', 'Ken', 'Mina']);
        // Home takes off the ¥36,000 the three paid themselves: the pot still owes it to them.
        expect(balances.notPaidBack).toBe(yen(36_000));
        expect(balances.markedCompleted).toBe(0);
        await expectBalancesAddUp(balances);
    });

    it('once the pot pays a member back, their paid in and the cash both drop by it', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        const ken = await addMember('Ken', '2026-01-02');
        await topUp(mina, yen(50_000));
        await topUp(ken, yen(50_000));
        const lunch = await paidThemselves(ken, yen(3_000));
        const before = await load();

        // Reimburse on the member's sheet only flips the status (MemberDetailSheet).
        await transactions.updateStatus(lunch, 'reimbursed');
        const after = await load();

        expect(byName(before).Ken.paidIn).toBe(yen(53_000));
        expect(byName(after).Ken).toEqual({ paidIn: yen(50_000), ownPocket: 0, share: yen(1_500), balance: yen(48_500) });
        expect(before.cash).toBe(yen(100_000));
        expect(after.cash).toBe(yen(97_000));
        expect(after.notPaidBack).toBe(0);
        await expectBalancesAddUp(before);
        await expectBalancesAddUp(after);
    });

    it('counts a member-paid expense marked completed as their own pocket, and keeps its total apart', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        const ken = await addMember('Ken', '2026-01-02');
        await topUp(mina, yen(10_000));
        await paidThemselves(ken, yen(1_000));
        const lunch = await add(ken, 'EXPENSE', yen(2_500), 'completed');

        const before = await load();
        // What to do when the pot already paid it back: set Paid by to The Pot (EditExpenseSheet).
        await transactions.update(lunch, { member_id: kittyId });
        const after = await load();

        expect(byName(before).Ken).toEqual({ paidIn: yen(3_500), ownPocket: yen(3_500), share: yen(1_750), balance: yen(1_750) });
        expect(before.cash).toBe(yen(10_000));
        expect(before.notPaidBack).toBe(yen(3_500));
        expect(before.markedCompleted).toBe(yen(2_500));
        await expectBalancesAddUp(before);

        expect(byName(after).Ken).toEqual({ paidIn: yen(1_000), ownPocket: yen(1_000), share: yen(1_750), balance: yen(-750) });
        expect(after.cash).toBe(yen(7_500));
        expect(after.markedCompleted).toBe(0);
        await expectBalancesAddUp(after);
    });

    it('treats an expense whose payer was changed to the pot as paid by the pot, whatever its status', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        await topUp(mina, yen(10_000));
        await add(kittyId, 'EXPENSE', yen(1_000), 'pending_reimbursement');
        await add(kittyId, 'EXPENSE', yen(500), 'reimbursed');

        const balances = await load();

        expect(byName(balances).Mina).toEqual({ paidIn: yen(10_000), ownPocket: 0, share: yen(1_500), balance: yen(8_500) });
        expect(balances.cash).toBe(yen(8_500));
        await expectBalancesAddUp(balances);
    });
});

describe('equal shares that do not divide evenly', () => {
    it('in yen, are whole yen and the leftover yen go to the members who joined first', async () => {
        await addMember('Ken', '2026-02-01');
        await addMember('Mina', '2026-01-01');
        await addMember('Jo', '2026-03-01');
        await potPaid(yen(100_001));

        const balances = await load();

        const shares = byName(balances);
        expect([shares.Mina.share, shares.Ken.share, shares.Jo.share]).toEqual([yen(33_334), yen(33_334), yen(33_333)]);
        for (const m of balances.members) expect(m.share % 100).toBe(0);
        expect(balances.share).toBe(yen(33_333));
        expect(balances.members.find((m) => m.member.name === 'Mina')!.rounding).toBe(yen(1));
        expect(balances.members.find((m) => m.member.name === 'Jo')!.rounding).toBe(0);
        await expectBalancesAddUp(balances);
    });

    it('give the same yen to the same members after a rename', async () => {
        const ken = await addMember('Ken', '2026-02-01');
        await addMember('Mina', '2026-01-01');
        await addMember('Jo', '2026-03-01');
        await potPaid(yen(100_000));
        await members.update(ken, { name: 'Aaron' });

        const shares = byName(await load());

        expect([shares.Mina.share, shares.Aaron.share, shares.Jo.share]).toEqual([yen(33_334), yen(33_333), yen(33_333)]);
    });

    it('in pounds, are whole pence', () => {
        expect(splitEqually(10000, 3, 'GBP')).toEqual([3334, 3333, 3333]);
        expect(splitEqually(10000, 3, 'JPY')).toEqual([3400, 3300, 3300]);
    });

    it('keep a yen amount saved with decimals (before the pot switched to yen) in the sum', () => {
        // ¥1,000.50 between two: one coin of difference, and the 50 below a yen to the first.
        const shares = splitEqually(100050, 2, 'JPY');
        expect(shares).toEqual([50050, 50000]);
        expect(shares[0] + shares[1]).toBe(100050);
    });
});

describe('a yen pot with amounts saved with decimals, before it switched to yen', () => {
    /** The number the screens write for a stored amount, in hundredths again: ¥1,000.40 reads ¥1,000. */
    const asShown = (amount: number) => yen(Number(formatCurrency(amount, 'JPY').replace(/[^\d-]/g, '')));
    const sumShown = (...amounts: number[]) => amounts.reduce((sum, amount) => sum + asShown(amount), 0);

    // Two of each: ¥0.40 twice is ¥0.80, which on its own would read ¥1 more than the two entries do.
    const TOP_UPS = [100040, 100040, 50050];
    const POT_PAID = [10040, 10040, 40];
    const KEN_PAID = [20040, 20040, 33350];

    async function fillPot() {
        const mina = await addMember('Mina', '2026-01-01');
        const ken = await addMember('Ken', '2026-01-02');
        for (const amount of TOP_UPS) await topUp(ken, amount);
        for (const amount of POT_PAID) await potPaid(amount);
        for (const amount of KEN_PAID) await paidThemselves(ken, amount);
        return { mina, ken };
    }

    it('has totals that are the sum of the entries as they are shown', async () => {
        const { ken } = await fillPot();
        const funded = sumShown(...TOP_UPS);
        const spent = sumShown(...POT_PAID, ...KEN_PAID);
        expect([funded, spent]).toEqual([yen(2_501), yen(934)]);

        const pot = (await accounts.getById(potId))!;
        expect(pot.balance).toBe(funded - spent);
        expect((await accounts.getAll()).find(({ id }) => id === potId)!.balance).toBe(funded - spent);
        expect(await transactions.getPotLevelStats(potId, 'JPY')).toMatchObject({ totalFunded: funded, totalSpent: spent });
        expect(await transactions.getContributionsByMember(ken, 'JPY')).toBe(funded);
        expect(await transactions.getOwedByMember(ken, 'JPY')).toBe(sumShown(...KEN_PAID));

        const balances = await load();
        expect(balances.spent).toBe(spent);
        expect(byName(balances)).toEqual({
            Mina: { paidIn: 0, ownPocket: 0, share: yen(467), balance: yen(-467) },
            Ken: { paidIn: yen(2_501 + 734), ownPocket: yen(734), share: yen(467), balance: yen(2_768) },
        });
        await expectBalancesAddUp(balances);
    });

    it('keeps every amount and the balance stored as they were', async () => {
        await fillPot();
        await accounts.getAll();
        await load();

        const stored = (await db.query('SELECT amount FROM transactions ORDER BY rowid')).values.map((row) => row.amount);
        expect(stored).toEqual([...TOP_UPS, ...POT_PAID, ...KEN_PAID]);
        const exact = [...TOP_UPS, ...POT_PAID.map((n) => -n), ...KEN_PAID.map((n) => -n)].reduce((sum, n) => sum + n, 0);
        expect((await db.query('SELECT balance FROM accounts WHERE id = ?', [potId])).values).toEqual([{ balance: exact }]);

        // Back in a currency with decimals, nothing is lost.
        await accounts.update(potId, { currency: 'GBP' });
        expect((await accounts.getById(potId))!.balance).toBe(exact);
        expect((await load()).spent).toBe([...POT_PAID, ...KEN_PAID].reduce((sum, n) => sum + n, 0));
    });
});

describe('members with no activity', () => {
    it('take an equal share and owe it to the pot', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        await addMember('Ken', '2026-01-02');
        await topUp(mina, yen(30_000));
        await potPaid(yen(10_000));

        const balances = await load();

        expect(byName(balances).Ken).toEqual({ paidIn: 0, ownPocket: 0, share: yen(5_000), balance: yen(-5_000) });
        expect(byName(balances).Mina.balance).toBe(yen(25_000));
        await expectBalancesAddUp(balances);
    });

    it('in a pot with no entries are all even', async () => {
        await addMember('Mina', '2026-01-01');
        await addMember('Ken', '2026-01-02');

        const balances = await load();

        expect(byName(balances)).toEqual({
            Ken: { paidIn: 0, ownPocket: 0, share: 0, balance: 0 },
            Mina: { paidIn: 0, ownPocket: 0, share: 0, balance: 0 },
        });
        expect(balances.cash).toBe(0);
        await expectBalancesAddUp(balances);
    });
});

describe('deleted members', () => {
    it('without entries are left out of the list and the split', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        const gone = await addMember('Sam', '2026-01-02');
        await members.softDelete(gone);
        await topUp(mina, yen(9_000));
        await potPaid(yen(3_000));

        const balances = await load();

        expect(balances.members.map((m) => m.member.name)).toEqual(['Mina']);
        expect(byName(balances).Mina.share).toBe(yen(3_000));
        await expectBalancesAddUp(balances);
    });

    it('with entries still in the pot stay in the split, marked removed and listed last', async () => {
        const mina = await addMember('Mina', '2026-01-02');
        const sam = await addMember('Sam', '2026-01-01');
        await topUp(mina, yen(20_000));
        await topUp(sam, yen(5_000));
        await paidThemselves(sam, yen(1_000));
        await potPaid(yen(9_000));
        await members.softDelete(sam);

        const balances = await load();

        expect(balances.members.map((m) => [m.member.name, m.removed])).toEqual([['Mina', false], ['Sam', true]]);
        expect(byName(balances).Sam).toEqual({ paidIn: yen(6_000), ownPocket: yen(1_000), share: yen(5_000), balance: yen(1_000) });
        await expectBalancesAddUp(balances);
    });
});

describe('a removed member whose only entry is paid back', () => {
    it('stays in the split, so nobody else\'s share changes', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        const ken = await addMember('Ken', '2026-01-02');
        await topUp(mina, yen(50_000));
        await potPaid(yen(20_000));
        const bill = await paidThemselves(ken, yen(4_000));
        await members.softDelete(ken);
        const before = await load();

        await transactions.updateStatus(bill, 'reimbursed');
        const after = await load();

        expect(byName(before)).toEqual({
            Mina: { paidIn: yen(50_000), ownPocket: 0, share: yen(12_000), balance: yen(38_000) },
            Ken: { paidIn: yen(4_000), ownPocket: yen(4_000), share: yen(12_000), balance: yen(-8_000) },
        });
        expect(byName(after)).toEqual({
            Mina: { paidIn: yen(50_000), ownPocket: 0, share: yen(12_000), balance: yen(38_000) },
            Ken: { paidIn: 0, ownPocket: 0, share: yen(12_000), balance: yen(-12_000) },
        });
        expect(after.members.map((m) => [m.member.name, m.removed])).toEqual([['Mina', false], ['Ken', true]]);
        await expectBalancesAddUp(before);
        await expectBalancesAddUp(after);
    });
});

describe('a pot with only pot-paid expenses', () => {
    it('has members owing their shares and the pot in the red by the same total', async () => {
        await addMember('Mina', '2026-01-01');
        await addMember('Ken', '2026-01-02');
        await addMember('Jo', '2026-01-03');
        await potPaid(yen(4_000));
        await potPaid(yen(6_500));

        const balances = await load();

        expect(balances.spent).toBe(yen(10_500));
        expect(balances.cash).toBe(yen(-10_500));
        expect(byName(balances)).toEqual({
            Jo: { paidIn: 0, ownPocket: 0, share: yen(3_500), balance: yen(-3_500) },
            Ken: { paidIn: 0, ownPocket: 0, share: yen(3_500), balance: yen(-3_500) },
            Mina: { paidIn: 0, ownPocket: 0, share: yen(3_500), balance: yen(-3_500) },
        });
        expect(balances.notPaidBack).toBe(0);
        await expectBalancesAddUp(balances);
    });
});

describe('what counts', () => {
    it('leaves out deleted entries and other pots\' entries', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        await topUp(mina, yen(10_000));
        const deleted = await potPaid(yen(4_000));
        await transactions.softDelete(deleted);
        const other = await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
        const otherMember = await addMember('Ken', '2026-01-01', other.accountId);
        await add(otherMember, 'DEPOSIT', yen(70_000), 'completed', { account_id: other.accountId });
        await add(other.kittyId, 'EXPENSE', yen(1_000), 'completed', { account_id: other.accountId });

        const balances = await load();

        expect(byName(balances)).toEqual({ Mina: { paidIn: yen(10_000), ownPocket: 0, share: 0, balance: yen(10_000) } });
        expect(balances.cash).toBe(yen(10_000));
        await expectBalancesAddUp(balances);
        await expectBalancesAddUp(await load(other.accountId), other.accountId);
    });

    it('keeps a deposit recorded as paid in by the pot itself apart, so the check still adds up', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        await topUp(mina, yen(10_000));
        await add(kittyId, 'DEPOSIT', yen(2_000), 'completed');

        const balances = await load();

        expect(byName(balances).Mina.paidIn).toBe(yen(10_000));
        expect(balances.notFromMembers).toBe(yen(2_000));
        expect(balances.cash).toBe(yen(12_000));
        await expectBalancesAddUp(balances);
    });

    it('with no members, splits nothing', async () => {
        await potPaid(yen(1_000));

        const balances = await load();

        expect(balances.members).toEqual([]);
        expect(balances.share).toBe(0);
        expect(balances.cash).toBe(yen(-1_000));
    });
});

describe('the Members block on Home (useMemberBalances)', () => {
    it('loads the current pot, and never shows another pot\'s numbers while switching', async () => {
        const mina = await addMember('Mina', '2026-01-01');
        await topUp(mina, yen(10_000));
        const other = await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
        mockAppContext.db = db.asPlugin;
        mockAppContext.account = (await accounts.getById(potId))!;

        const { result, rerender } = renderHook(() => useMemberBalances());
        await waitFor(() => expect(result.current.balances).not.toBeNull());
        expect(byName(result.current.balances!).Mina.paidIn).toBe(yen(10_000));

        mockAppContext.account = (await accounts.getById(other.accountId))!;
        rerender();
        expect(result.current.balances).toBeNull();
        expect(result.current.error).toBe(false); // loading, not failed
        await waitFor(() => expect(result.current.balances).not.toBeNull());
        expect(result.current.balances!.members).toEqual([]);
    });

    it('says so when the pot cannot be read, also when older numbers were up, and recovers on the next read', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const mina = await addMember('Mina', '2026-01-01');
        await topUp(mina, yen(10_000));
        const account = (await accounts.getById(potId))!;
        mockAppContext.db = db.asPlugin;
        mockAppContext.account = account;
        const { result, rerender } = renderHook(() => useMemberBalances());
        await waitFor(() => expect(result.current.balances).not.toBeNull());
        expect(result.current.error).toBe(false);

        const query = jest.spyOn(db.asPlugin, 'query').mockRejectedValue(new Error('disk I/O error'));
        mockAppContext.account = { ...account }; // reloadAccount gives a new object, which reads again
        rerender();
        await waitFor(() => expect(result.current.error).toBe(true));
        expect(result.current.balances).toBeNull();

        query.mockRestore();
        mockAppContext.account = { ...account };
        rerender();
        await waitFor(() => expect(result.current.error).toBe(false));
        expect(byName(result.current.balances!).Mina.paidIn).toBe(yen(10_000));
    });
});
