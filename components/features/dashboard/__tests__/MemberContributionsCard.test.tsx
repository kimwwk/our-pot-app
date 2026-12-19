/**
 * Home and the Members tab, side by side on the same real SQLite database:
 * what Home says beside each member must agree with the Members tab.
 *
 * Home marks a member "Low" only when the Members tab says they owe the pot,
 * with the same amount. Anyone else waiting to be paid back is told so, never
 * that they owe it.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemberContributionsCard } from '../MemberContributionsCard';
import MembersPage from '@/app/(tabs)/members/page';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import type { Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/components/sheets/MemberDetailSheet', () => ({ MemberDetailSheet: () => null }));
const mockApp: { db: unknown; account: { id: string; currency: string } | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let potId: string;
let kittyId: string;
let added = 0;

beforeEach(async () => {
    silenceAppLogs();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    kittyId = (await db.query('SELECT id FROM members WHERE is_kitty = 1')).values[0].id as string;
    mockApp.db = db.asPlugin;
    mockApp.account = { id: potId, currency: 'JPY' };
    for (const name of ['Mina', 'Ken']) {
        await new MemberRepository(db.asPlugin).create({
            id: name, account_id: potId, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
        });
    }
});

type Entry = [who: 'Mina' | 'Ken' | 'Pot', type: Transaction['type'], yen: number, status?: Transaction['status']];

/** Stored in hundredths: ¥5,000 is 500000. */
async function add(entries: Entry[]) {
    for (const [who, type, yen, status = 'completed'] of entries) {
        await new TransactionRepository(db.asPlugin).create({
            id: `tx-${++added}`, account_id: potId, member_id: who === 'Pot' ? kittyId : who, type, amount: yen * 100,
            description: 'Shop', date: '2026-12-01', status, created_at: STAMP, updated_at: STAMP,
        });
    }
}

/** Both screens as the user sees them. */
async function openBoth() {
    const home = render(<MemberContributionsCard />).container;
    const membersTab = render(<MembersPage />).container;
    await within(home).findByText('Mina');
    const whoOwesWhom = (await within(membersTab).findByRole('heading', { name: 'Who owes whom' })).parentElement!.textContent!;
    return {
        /** Everything Home shows in Ken's row. */
        home: within(home).queryByText('Ken')?.closest('.gap-3')?.textContent,
        membersTab: within(membersTab).getByText('Ken').closest('button')!.textContent!,
        whoOwesWhom,
    };
}

const topUp = (yen: number): Entry => ['Ken', 'DEPOSIT', yen];
const potPaid = (yen: number): Entry => ['Pot', 'EXPENSE', yen];
const kenPaid = (yen: number, status: Transaction['status']): Entry => ['Ken', 'EXPENSE', yen, status];

// Mina topped up ¥10,000 in every case. A plus is what the pot owes Ken.
it.each<[string, Entry[], { home: string; balance: string; owes?: string }]>([
    ['topped up, and the pot owes them', [topUp(10_000), potPaid(6_000)],
        { home: 'KeKen¥10,000', balance: '+¥7,000' }],
    ['topped up too little for their share', [topUp(1_000), potPaid(6_000)],
        { home: 'KeKenLow¥1,000Needs to top up ¥2,000', balance: '-¥2,000', owes: '¥2,000' }],
    ['topped up far less than Mina, but little is spent', [topUp(1_000), potPaid(500)],
        { home: 'KeKen¥1,000', balance: '+¥750' }],
    ['paid themselves, with no top-up', [kenPaid(7_000, 'pending_reimbursement')],
        { home: 'KeKen¥0To be paid back ¥7,000', balance: '+¥3,500' }],
    ['topped up, and paid themselves', [topUp(10_000), kenPaid(4_000, 'pending_reimbursement')],
        { home: 'KeKen¥10,000To be paid back ¥4,000', balance: '+¥12,000' }],
    ['topped up, and already paid back', [topUp(10_000), kenPaid(5_000, 'reimbursed')],
        { home: 'KeKen¥10,000', balance: '+¥7,500' }],
    ['one expense marked completed, one to be paid back', [topUp(10_000), kenPaid(3_000, 'completed'), kenPaid(4_000, 'pending_reimbursement')],
        { home: 'KeKen¥10,000To be paid back ¥4,000', balance: '+¥13,500' }],
    ['a large expense marked completed, with no top-up', [kenPaid(30_000, 'completed')],
        { home: 'KeKen¥0', balance: '+¥15,000' }],
    ['no entries', [],
        { home: 'KeKen¥0', balance: '¥0' }],
    ['owes the pot, with two expenses to be paid back', [topUp(1_000), kenPaid(2_000, 'pending_reimbursement'), kenPaid(1_000, 'pending_reimbursement'), potPaid(9_000)],
        { home: 'KeKenLow¥1,000Needs to top up ¥2,000After taking off ¥3,000 they paid', balance: '-¥2,000', owes: '¥2,000' }],
    // ¥0.40 left from before the pot switched to yen, all in Ken's share.
    ['owes less than half a yen', [potPaid(0.4)],
        { home: 'KeKen¥0', balance: '¥0' }],
])('agrees with the Members tab: %s', async (_case, entries, expected) => {
    await add([['Mina', 'DEPOSIT', 10_000], ...entries]);

    const { home, membersTab, whoOwesWhom } = await openBoth();

    expect(home).toBe(expected.home);
    expect(membersTab).toContain(`Balance${expected.balance}`);
    if (expected.owes) expect(whoOwesWhom).toContain(`Ken owes the pot${expected.owes}`);
    else expect(whoOwesWhom).not.toContain('Ken owes the pot');
});

it('shows the cents a member owes, as the Members tab does', async () => {
    mockApp.account = { id: potId, currency: 'CAD' };
    await add([['Mina', 'DEPOSIT', 100], topUp(10), potPaid(45.5)]);

    const { home, membersTab, whoOwesWhom } = await openBoth();

    expect(home).toBe('KeKenLow$10.00Needs to top up $12.75');
    expect(membersTab).toContain('Balance-$12.75');
    expect(whoOwesWhom).toContain('Ken owes the pot$12.75');
});

it('updates when the account is reloaded after a change', async () => {
    await add([['Mina', 'DEPOSIT', 10_000]]);
    const { container, rerender } = render(<MemberContributionsCard />);
    const ken = async () => (await within(container).findByText('Ken')).closest('.gap-3')!.textContent;
    expect(await ken()).toBe('KeKen¥0');

    // What reloadAccount() does: the same pot, read again as a new object.
    await add([potPaid(6_000)]);
    mockApp.account = { ...mockApp.account! };
    rerender(<MemberContributionsCard />);

    await waitFor(async () => expect(await ken()).toBe('KeKenLow¥0Needs to top up ¥3,000'));
});

it('leaves out a removed member, whom the Members tab marks as removed', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], kenPaid(7_000, 'pending_reimbursement')]);
    await new MemberRepository(db.asPlugin).softDelete('Ken');

    const { home, membersTab } = await openBoth();

    expect(home).toBeUndefined();
    expect(membersTab).toContain('removed');
});

it('has no button that does nothing', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], potPaid(6_000)]);
    render(<MemberContributionsCard />);

    expect(await screen.findByText('Low')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
});
