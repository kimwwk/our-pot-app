/**
 * What Home says beside each member, on a real SQLite database.
 *
 * A member who paid for something themselves is waiting to be paid back: the
 * pot owes them. Home must never say that they owe, or show it as a minus,
 * which on the Members tab means "owes the pot".
 */
import { render, screen } from '@testing-library/react';
import { MemberContributionsCard } from '../MemberContributionsCard';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import type { Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
const mockApp: { db: unknown; account: { id: string; currency: string } | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let potId: string;

beforeEach(async () => {
    silenceAppLogs();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    mockApp.db = db.asPlugin;
    mockApp.account = { id: potId, currency: 'JPY' };
    for (const name of ['Mina', 'Ken']) {
        await new MemberRepository(db.asPlugin).create({
            id: name, account_id: potId, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
        });
    }
});

/** Stored in hundredths: ¥5,000 is 500000. */
async function add(who: string, type: Transaction['type'], yen: number, description: string, status: Transaction['status'] = 'completed') {
    await new TransactionRepository(db.asPlugin).create({
        id: description, account_id: potId, member_id: who, type, amount: yen * 100, description,
        date: '2026-12-01', status, created_at: STAMP, updated_at: STAMP,
    });
}

/** Everything Home shows in one member's row. */
async function rowOf(name: string): Promise<string> {
    return (await screen.findByText(name)).closest('.gap-3')!.textContent!;
}

it('says a member who paid themselves is to be paid back, not that they owe', async () => {
    await add('Mina', 'DEPOSIT', 10_000, 'Top-up');
    await add('Ken', 'DEPOSIT', 10_000, 'Top-up by Ken');
    await add('Ken', 'EXPENSE', 5_000, 'Lunch', 'pending_reimbursement');
    render(<MemberContributionsCard />);

    expect(await rowOf('Ken')).toBe('KKen¥10,000To be paid back ¥5,000');
    expect(await rowOf('Mina')).toBe('MMina¥10,000');
});

it('shows what the pot owes a member with few top-ups, with no minus', async () => {
    await add('Mina', 'DEPOSIT', 10_000, 'Top-up');
    await add('Ken', 'DEPOSIT', 1_000, 'Top-up by Ken');
    await add('Ken', 'EXPENSE', 5_000, 'Lunch', 'pending_reimbursement');
    await add('Ken', 'EXPENSE', 2_000, 'Taxi', 'pending_reimbursement');
    render(<MemberContributionsCard />);

    expect(await rowOf('Ken')).toBe('KKenLow¥7,000To be paid backNudge');
});

it('says nothing about paying back once the member has been reimbursed', async () => {
    await add('Mina', 'DEPOSIT', 10_000, 'Top-up');
    await add('Ken', 'DEPOSIT', 1_000, 'Top-up by Ken');
    await add('Ken', 'EXPENSE', 5_000, 'Lunch', 'reimbursed');
    render(<MemberContributionsCard />);

    expect(await rowOf('Ken')).toBe('KKenLow¥1,000Needs to top upNudge');
});
