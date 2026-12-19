/**
 * @jest-environment jsdom
 */
/**
 * The activity list shows every entry of the month on screen, however big the
 * pot, and its month slider reaches every month that has entries.
 *
 * Runs the Transactions tab's data code (useMonthTransactions and the
 * repository) against a real SQLite database. Time zones are covered in
 * lib/utils/__tests__/months.test.ts: entries are stored as the phone's
 * calendar day, so once the month is known the database compares text.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { useMonthTransactions } from '@/lib/data/hooks/useMonthTransactions';
import { monthBounds, monthKey, monthsToShow } from '@/lib/utils/months';
import type { Account, Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
const mockAppContext: { db: unknown; account: Account | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({
    useSQLite: () => ({ db: mockAppContext.db, isInitialized: true, error: null }),
}));
jest.mock('@/lib/data/contexts/AccountContext', () => ({
    useAccount: () => ({ account: mockAppContext.account }),
}));

let db: NodeSQLiteConnection;
let transactions: TransactionRepository;
let potId: string;
let kittyId: string;

beforeEach(async () => {
    silenceAppLogs();
    usePlatform('android');
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    transactions = new TransactionRepository(db.asPlugin);
    potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    kittyId = (await db.query('SELECT id FROM members WHERE is_kitty = 1')).values[0].id as string;
    mockAppContext.db = db.asPlugin;
    mockAppContext.account = await new AccountRepository(db.asPlugin).getById(potId);
});

/** Entries on the given days (YYYY-MM-DD), each 1.00, written in one batch as the app's own writes are. */
async function addEntries(dates: string[], extra: Partial<Transaction> = {}) {
    const start = (await db.query('SELECT COUNT(*) AS n FROM transactions')).values[0].n as number;
    await db.asPlugin.executeSet(dates.map((date, i) => ({
        statement: `INSERT INTO transactions (id, account_id, member_id, type, amount, description, date, status, created_at, updated_at, deleted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)`,
        values: [
            extra.id ?? `tx-${start + i}`, extra.account_id ?? potId, kittyId, extra.type ?? 'EXPENSE', extra.amount ?? 100,
            `Entry ${start + i}`, date, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', extra.deleted_at ?? null,
        ],
    })));
}

function inMonth(year: number, month: number) {
    const { start, end } = monthBounds(new Date(year, month - 1, 1));
    return transactions.getInDateRange(potId, start, end);
}

/** `count` days spread over one month, as YYYY-MM-DD. */
function daysOf(month: string, count: number) {
    return Array.from({ length: count }, (_, i) => `${month}-${String((i % 28) + 1).padStart(2, '0')}`);
}

describe('a month', () => {
    it('holds exactly the entries dated from its first to its last day', async () => {
        await addEntries(['2026-02-28', '2026-03-01', '2026-03-15', '2026-03-31', '2026-04-01']);

        expect((await inMonth(2026, 3)).map((t) => t.date)).toEqual(['2026-03-31', '2026-03-15', '2026-03-01']);
        expect((await inMonth(2026, 2)).map((t) => t.date)).toEqual(['2026-02-28']);
        expect((await inMonth(2026, 4)).map((t) => t.date)).toEqual(['2026-04-01']);
    });

    it('across New Year, December and January keep their own entries', async () => {
        await addEntries(['2026-12-31', '2027-01-01']);

        expect((await inMonth(2026, 12)).map((t) => t.date)).toEqual(['2026-12-31']);
        expect((await inMonth(2027, 1)).map((t) => t.date)).toEqual(['2027-01-01']);
    });

    it('shows every entry when it has more than 200', async () => {
        await addEntries(daysOf('2026-03', 250));
        await addEntries(daysOf('2026-04', 120)); // newer entries, which filled the old 200-row window first

        const march = await inMonth(2026, 3);

        expect(march).toHaveLength(250);
        expect(march.reduce((sum, t) => sum + t.amount, 0)).toBe(25000);
    });

    it('leaves out deleted entries and other pots\' entries', async () => {
        await addEntries(['2026-03-10']);
        await addEntries(['2026-03-11'], { id: 'tx-deleted', deleted_at: '2026-03-12T00:00:00.000Z' });
        await new AccountRepository(db.asPlugin).create({
            id: 'pot-other', name: 'Other', emoji: '🏠', currency: 'GBP', balance: 0,
            created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
        });
        await addEntries(['2026-03-12'], { id: 'tx-other-pot', account_id: 'pot-other' });

        expect((await inMonth(2026, 3)).map((t) => t.date)).toEqual(['2026-03-10']);
    });
});

describe('a pot with entries older than six months', () => {
    it('lets the slider reach back to its oldest entry, and that month loads', async () => {
        await addEntries(['2024-05-02', '2024-05-20', '2025-09-09', '2026-12-01']);

        const { oldest, newest } = await transactions.getDateRange(potId);
        const months = monthsToShow(oldest, newest, new Date(2026, 11, 18));

        expect(monthKey(months[0])).toBe('2024-05');
        expect(months).toHaveLength(32); // May 2024 to December 2026, empty months included
        expect((await inMonth(2024, 5)).map((t) => t.date)).toEqual(['2024-05-20', '2024-05-02']);
    });

    it('with several thousand entries, every entry is in exactly one month', async () => {
        const dates: string[] = [];
        for (let day = 0; day < 4000; day++) {
            const date = new Date(2023, 0, 1 + Math.floor(day / 3));
            dates.push(`${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`);
        }
        await addEntries(dates);

        const { oldest, newest } = await transactions.getDateRange(potId);
        let found = 0;
        for (const month of monthsToShow(oldest, newest, new Date(2026, 11, 18))) {
            found += (await inMonth(month.getFullYear(), month.getMonth() + 1)).length;
        }

        expect(found).toBe(4000);
    });
});

describe('the Transactions tab (useMonthTransactions)', () => {
    it('reads each month from the database when it is shown', async () => {
        await addEntries(daysOf('2024-01', 3));
        await addEntries(daysOf('2026-03', 230));

        const { result, rerender } = renderHook(({ month }) => useMonthTransactions(month), {
            initialProps: { month: new Date(2026, 2, 18) },
        });

        await waitFor(() => expect(result.current.transactions).toHaveLength(230));
        expect(monthKey(result.current.months[0])).toBe('2024-01');

        rerender({ month: new Date(2024, 0, 1) });
        await waitFor(() => expect(result.current.transactions).toHaveLength(3));
        expect(result.current.transactions.every((t) => t.date.startsWith('2024-01'))).toBe(true);

        rerender({ month: new Date(2025, 5, 1) });
        await waitFor(() => expect(result.current.transactions).toEqual([]));
    });

    it('shows a new entry, and a new oldest month, after a refetch', async () => {
        await addEntries(['2026-03-05']);
        const { result } = renderHook(() => useMonthTransactions(new Date(2026, 2, 1)));
        await waitFor(() => expect(result.current.transactions).toHaveLength(1));

        await addEntries(['2026-03-06', '2023-07-14']);
        act(() => result.current.refetch());

        await waitFor(() => expect(result.current.transactions).toHaveLength(2));
        expect(monthKey(result.current.months[0])).toBe('2023-07');
    });
});
