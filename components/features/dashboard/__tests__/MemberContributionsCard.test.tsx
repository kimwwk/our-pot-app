/**
 * The Members block on Home, on a real SQLite database: what each member topped
 * up, what the pot still has to pay them back, and who is marked "Low".
 *
 * A member is "Low" only when their balance is below zero, and "Needs to top up"
 * is that balance. Nobody the pot owes is told that they owe it.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemberContributionsCard } from '../MemberContributionsCard';
import { KittyBalanceCard } from '../KittyBalanceCard';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { loadPotBalances } from '@/lib/data/member-balances';
import type { Account, Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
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

/** Home's Members block as the user sees it, and Ken's balance behind it. */
async function openHome() {
    const home = render(<MemberContributionsCard />).container;
    await within(home).findByText('Mina');
    const { members } = await loadPotBalances(db.asPlugin, mockApp.account as Account);
    return {
        /** Everything Home shows in Ken's row. */
        ken: within(home).queryByText('Ken')?.closest('.gap-3')?.textContent,
        /** In the pot's currency. A plus is what the pot owes Ken, a minus what Ken owes the pot. */
        balance: members.find(({ member }) => member.name === 'Ken')!.balance / 100,
    };
}

const topUp = (yen: number): Entry => ['Ken', 'DEPOSIT', yen];
const potPaid = (yen: number): Entry => ['Pot', 'EXPENSE', yen];
const kenPaid = (yen: number, status: Transaction['status']): Entry => ['Ken', 'EXPENSE', yen, status];

// Mina topped up ¥10,000 in every case.
it.each<[string, Entry[], { ken: string; balance: number }]>([
    ['topped up more than their part', [topUp(10_000), potPaid(6_000)],
        { ken: 'KeKen¥10,000', balance: 7_000 }],
    ['topped up too little for their part', [topUp(1_000), potPaid(6_000)],
        { ken: 'KeKenLow¥1,000Needs to top up ¥2,000', balance: -2_000 }],
    ['topped up far less than Mina, but little is spent', [topUp(1_000), potPaid(500)],
        { ken: 'KeKen¥1,000', balance: 750 }],
    ['paid themselves, with no top-up', [kenPaid(7_000, 'pending_reimbursement')],
        { ken: 'KeKen¥0To be paid back ¥7,000', balance: 3_500 }],
    ['topped up, and paid themselves', [topUp(10_000), kenPaid(4_000, 'pending_reimbursement')],
        { ken: 'KeKen¥10,000To be paid back ¥4,000', balance: 12_000 }],
    ['topped up, and already paid back', [topUp(10_000), kenPaid(5_000, 'reimbursed')],
        { ken: 'KeKen¥10,000', balance: 7_500 }],
    ['one expense marked completed, one to be paid back', [topUp(10_000), kenPaid(3_000, 'completed'), kenPaid(4_000, 'pending_reimbursement')],
        { ken: 'KeKen¥10,000To be paid back ¥4,000', balance: 13_500 }],
    ['a large expense marked completed, with no top-up', [kenPaid(30_000, 'completed')],
        { ken: 'KeKen¥0', balance: 15_000 }],
    ['no entries', [],
        { ken: 'KeKen¥0', balance: 0 }],
    ['topped up exactly their part', [topUp(3_000), potPaid(6_000)],
        { ken: 'KeKen¥3,000', balance: 0 }],
    ['needs to top up, with two expenses to be paid back', [topUp(1_000), kenPaid(2_000, 'pending_reimbursement'), kenPaid(1_000, 'pending_reimbursement'), potPaid(9_000)],
        { ken: 'KeKenLow¥1,000Needs to top up ¥2,000After taking off ¥3,000 they paid', balance: -2_000 }],
    // ¥0.40 from before the pot switched to yen reads ¥0 in the list, so nobody owes anything for it.
    ['an expense of less than half a yen', [potPaid(0.4)],
        { ken: 'KeKen¥0', balance: 0 }],
])('%s', async (_case, entries, expected) => {
    await add([['Mina', 'DEPOSIT', 10_000], ...entries]);

    expect(await openHome()).toEqual(expected);
});

it('shows the cents someone needs to top up', async () => {
    mockApp.account = { id: potId, currency: 'CAD' };
    await add([['Mina', 'DEPOSIT', 100], topUp(10), potPaid(45.5)]);

    expect(await openHome()).toEqual({ ken: 'KeKenLowCA$10.00Needs to top up CA$12.75', balance: -12.75 });
});

// Amounts behind it are in hundredths: cash in the pot, and what people paid themselves.
it.each<[string, Entry[], { cash: number; notPaidBack: number; total: string }]>([
    ['what people paid themselves is taken off', [topUp(10_000), potPaid(6_000), kenPaid(1_500, 'pending_reimbursement'), kenPaid(700, 'completed'), kenPaid(300, 'reimbursed')],
        { cash: 370_000, notPaidBack: 220_000, total: '¥1,500' }],
    ['more was used than put in', [topUp(1_000), potPaid(5_000)],
        { cash: -400_000, notPaidBack: 0, total: '-¥4,000' }],
    ['people paid more themselves than the pot has', [topUp(1_000), kenPaid(5_000, 'pending_reimbursement')],
        { cash: 100_000, notPaidBack: 500_000, total: '-¥4,000' }],
])('the total at the top of Home: %s', async (_case, entries, { cash, notPaidBack, total }) => {
    await add(entries);
    const account = (await new AccountRepository(db.asPlugin).getById(potId))!;
    mockApp.account = { ...account, currency: 'JPY' };

    expect(await loadPotBalances(db.asPlugin, account)).toMatchObject({ cash, notPaidBack });
    const home = render(<KittyBalanceCard />).container;
    await act(async () => {});
    expect(home.textContent).toBe(`${total}Total Balance`);
});

it('puts who needs to top up first, then everyone by what they topped up, each with a bar', async () => {
    await new MemberRepository(db.asPlugin).create({
        id: 'Jo', account_id: potId, name: 'Jo', role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
    });
    await add([topUp(10_000), ['Mina', 'DEPOSIT', 40_000], potPaid(27_000)]);
    const { container } = render(<MemberContributionsCard />);
    await screen.findByText('Mina');

    expect([...container.querySelectorAll('.gap-3')].map((row) => row.textContent))
        .toEqual(['JoJoLow¥0Needs to top up ¥9,000', 'MiMina¥40,000', 'KeKen¥10,000']);
    expect([...container.querySelectorAll<HTMLElement>('[style*="width"].bg-primary\\/60')].map((bar) => bar.style.width))
        .toEqual(['100%', '25%']);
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

it('leaves out a removed member', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], kenPaid(7_000, 'pending_reimbursement')]);
    await new MemberRepository(db.asPlugin).softDelete('Ken');

    expect((await openHome()).ken).toBeUndefined();
});

it('has no button that does nothing', async () => {
    await add([['Mina', 'DEPOSIT', 10_000], potPaid(6_000)]);
    render(<MemberContributionsCard />);

    expect(await screen.findByText('Low')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
});

it('a pot with no members says where to add them', async () => {
    for (const name of ['Mina', 'Ken']) await new MemberRepository(db.asPlugin).softDelete(name);
    render(<MemberContributionsCard />);

    expect(await screen.findByText('Add household members to start tracking contributions and shared expenses')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Members' }));
    expect(mockPush.mock.calls).toEqual([['/settings']]);
});

it('says so when the members cannot be read, instead of loading for ever', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await db.asPlugin.execute('ALTER TABLE transactions RENAME TO unreadable');
    render(<MemberContributionsCard />);

    expect(await screen.findByText('The members could not be loaded. Try again in a moment.')).toBeTruthy();
});

it('never shows the answer for a pot the user has left', async () => {
    await add([['Mina', 'DEPOSIT', 10_000]]);
    await db.asPlugin.run(`INSERT INTO accounts (id, name, currency, balance, created_at, updated_at) VALUES ('pot-trip', 'Trip', 'JPY', 0, ?, ?)`, [STAMP, STAMP]);
    await new MemberRepository(db.asPlugin).create({
        id: 'Yui', account_id: 'pot-trip', name: 'Yui', role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
    });
    let answerForHome = () => {};
    const query = db.query.bind(db);
    jest.spyOn(db, 'query').mockImplementation(async (statement, values = []) => {
        const result = await query(statement, values);
        if (values.includes(potId)) await new Promise<void>((resolve) => { const before = answerForHome; answerForHome = () => { before(); resolve(); }; });
        return result;
    });
    const { rerender } = render(<MemberContributionsCard />);
    await act(async () => {});

    mockApp.account = { id: 'pot-trip', currency: 'JPY' };
    rerender(<MemberContributionsCard />);
    expect(await screen.findByText('Yui')).toBeTruthy();
    await act(async () => answerForHome());

    expect(screen.getByText('Yui')).toBeTruthy();
    expect(screen.queryByText('Mina')).toBeNull();
});
