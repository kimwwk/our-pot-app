/**
 * Home and the Members page, side by side on the same real SQLite database:
 * what Home says beside each member must agree with the Members page.
 *
 * Both say "¥7,000 left" or "Needs to put in ¥2,000", with the same amount.
 * Home adds what is still to be paid back, which the Members page counts in "Put in".
 */
import { render, waitFor, within } from '@testing-library/react';
import { MemberContributionsCard } from '../MemberContributionsCard';
import { KittyBalanceCard } from '../KittyBalanceCard';
import MembersPage from '@/app/(tabs)/members/page';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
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
    const membersPage = render(<MembersPage />).container;
    await within(home).findByText('Mina');
    return {
        /** Everything Home shows in Ken's row. */
        home: within(home).queryByText('Ken')?.closest('.gap-3')?.textContent,
        membersPage: (await within(membersPage).findByText('Ken')).closest('button')!.textContent!,
        leftInThePot: within(membersPage).getByText('Left in the pot').parentElement!.textContent!,
    };
}

const topUp = (yen: number): Entry => ['Ken', 'DEPOSIT', yen];
const potPaid = (yen: number): Entry => ['Pot', 'EXPENSE', yen];
const kenPaid = (yen: number, status: Transaction['status']): Entry => ['Ken', 'EXPENSE', yen, status];

// Mina topped up ¥10,000 in every case.
it.each<[string, Entry[], { line: string; home?: string }]>([
    ['topped up more than they used', [topUp(10_000), potPaid(6_000)],
        { line: '¥7,000 left' }],
    ['topped up too little for what they used', [topUp(1_000), potPaid(6_000)],
        { line: 'Needs to put in ¥2,000' }],
    ['topped up far less than Mina, but little is spent', [topUp(1_000), potPaid(500)],
        { line: '¥750 left' }],
    ['paid themselves, with no top-up', [kenPaid(7_000, 'pending_reimbursement')],
        { line: '¥3,500 left', home: 'To be paid back ¥7,000, already counted' }],
    ['topped up, and paid themselves', [topUp(10_000), kenPaid(4_000, 'pending_reimbursement')],
        { line: '¥12,000 left', home: 'To be paid back ¥4,000, already counted' }],
    ['topped up, and already paid back', [topUp(10_000), kenPaid(5_000, 'reimbursed')],
        { line: '¥7,500 left' }],
    ['one expense marked completed, one to be paid back', [topUp(10_000), kenPaid(3_000, 'completed'), kenPaid(4_000, 'pending_reimbursement')],
        { line: '¥13,500 left', home: 'To be paid back ¥4,000, already counted' }],
    ['a large expense marked completed, with no top-up', [kenPaid(30_000, 'completed')],
        { line: '¥15,000 left' }],
    ['no entries', [],
        { line: 'Nothing put in yet' }],
    ['used exactly what they put in', [topUp(3_000), potPaid(6_000)],
        { line: '¥0 left, nothing to put in' }],
    ['needs to put in, with two expenses to be paid back', [topUp(1_000), kenPaid(2_000, 'pending_reimbursement'), kenPaid(1_000, 'pending_reimbursement'), potPaid(9_000)],
        { line: 'Needs to put in ¥2,000', home: 'To be paid back ¥3,000, already counted' }],
    // ¥0.40 left from before the pot switched to yen, all in Ken's share.
    ['used less than half a yen', [potPaid(0.4)],
        { line: 'Nothing put in yet' }],
])('says the same as the Members page: %s', async (_case, entries, expected) => {
    await add([['Mina', 'DEPOSIT', 10_000], ...entries]);

    const { home, membersPage } = await openBoth();

    expect(home).toBe(`KeKen${expected.line}${expected.home ?? ''}`);
    expect(membersPage).toMatch(new RegExp(`^KeKen${expected.line}(Put in|$)`));
});

it('shows the cents someone needs to put in, as the Members page does', async () => {
    mockApp.account = { id: potId, currency: 'CAD' };
    await add([['Mina', 'DEPOSIT', 100], topUp(10), potPaid(45.5)]);

    const { home, membersPage } = await openBoth();

    expect(home).toBe('KeKenNeeds to put in $12.75');
    expect(membersPage).toBe('KeKenNeeds to put in $12.75Put in $10.00Used $22.75');
});

it('"Left in the pot" on the Members page is the total Home shows', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], potPaid(6_000), kenPaid(1_500, 'pending_reimbursement'), kenPaid(700, 'completed'), kenPaid(300, 'reimbursed')]);
    const account = (await new AccountRepository(db.asPlugin).getById(potId))!;
    mockApp.account = { ...account, currency: 'JPY' };

    const { leftInThePot } = await openBoth();
    const total = render(<KittyBalanceCard />).container;

    expect(total.textContent).toBe('¥1,500Left in the pot');
    expect(leftInThePot).toBe('Left in the pot¥1,500¥3,700 in the pot now − ¥2,200 people paid with their own money');
});

it('updates when the account is reloaded after a change', async () => {
    await add([['Mina', 'DEPOSIT', 10_000]]);
    const { container, rerender } = render(<MemberContributionsCard />);
    const ken = async () => (await within(container).findByText('Ken')).closest('.gap-3')!.textContent;
    expect(await ken()).toBe('KeKenNothing put in yet');

    // What reloadAccount() does: the same pot, read again as a new object.
    await add([potPaid(6_000)]);
    mockApp.account = { ...mockApp.account! };
    rerender(<MemberContributionsCard />);

    await waitFor(async () => expect(await ken()).toBe('KeKenNeeds to put in ¥3,000'));
});

it('leaves out a removed member, whom the Members page marks as no longer in the pot', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], kenPaid(7_000, 'pending_reimbursement')]);
    await new MemberRepository(db.asPlugin).softDelete('Ken');

    const { home, membersPage } = await openBoth();

    expect(home).toBeUndefined();
    expect(membersPage).toContain('No longer in this pot');
});

it('has no button that does nothing', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], potPaid(6_000)]);
    const home = render(<MemberContributionsCard />);

    expect(await home.findByText('Ken')).toBeTruthy();
    expect(home.queryByRole('button')).toBeNull();
});

it('opens the Members page with a tap on any person, also one who needs to put in', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], potPaid(6_000)]);
    const home = render(<MemberContributionsCard />);
    await home.findByText('Ken');

    const rows = home.getAllByRole('link').map((row) => [row.textContent, row.getAttribute('href')]);
    expect(rows).toEqual([
        ['KeKenNeeds to put in ¥3,000', '/members'],
        ['MiMina¥7,000 left', '/members'],
    ]);
});
