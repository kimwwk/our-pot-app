/**
 * After the user approves an AI proposal, the numbers on screen are the saved
 * ones: Home's total and its Members block, and the pot list in the header.
 * Updating them never changes which pot is open.
 *
 * Only the AI's side of the chat is replaced. The Agent tab with its Approve
 * button, the account and proposal contexts, the other screens and the SQLite
 * database are the real ones.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { KittyBalanceCard } from '@/components/features/dashboard/KittyBalanceCard';
import { MemberContributionsCard } from '@/components/features/dashboard/MemberContributionsCard';
import { PotSwitcher } from '@/components/common/PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider } from '@/lib/data/contexts/ChangeSetContext';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { ChangeSetRepository } from '@/lib/data/repositories/ChangeSetRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { createPot } from '@/lib/data/actions/createPot';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';

type ToolCall = { toolName: string; toolCallId: string; input: Record<string, unknown> };
type ToolOutput = { toolCallId: string; output?: { success: boolean } };

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/components/sheets/PotSheet', () => ({ PotSheet: () => null }));

const mockChat = {
    onToolCall: jest.fn<Promise<void>, [{ toolCall: ToolCall }]>(),
    addToolOutput: jest.fn<void, [ToolOutput]>(),
};
jest.mock('ai', () => ({
    DefaultChatTransport: class {},
    lastAssistantMessageIsCompleteWithToolCalls: () => false,
}));
jest.mock('@ai-sdk/react', () => ({
    Chat: class {
        status = 'ready';
        addToolOutput = mockChat.addToolOutput;
        constructor({ onToolCall }: { onToolCall: typeof mockChat.onToolCall }) {
            mockChat.onToolCall = onToolCall;
        }
    },
    useChat: () => ({ messages: [], status: 'ready', error: undefined }),
}));

const mockApp: { db: unknown } = { db: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db, isInitialized: true }) }));

/** Runs instead of the account context's reloadAccount when a test sets it. */
let mockReload: (() => Promise<void>) | null = null;
jest.mock('@/lib/data/contexts/AccountContext', () => {
    const actual = jest.requireActual('@/lib/data/contexts/AccountContext');
    return {
        ...actual,
        useAccount: () => {
            const context = actual.useAccount();
            return { ...context, reloadAccount: () => (mockReload ?? context.reloadAccount)() };
        },
    };
});

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let potId: string;
let groceriesId: string;

beforeEach(async () => {
    silenceAppLogs();
    window.scrollTo = jest.fn(); // the card's animation calls it; jsdom has none
    mockReload = null;
    mockChat.addToolOutput.mockClear();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    const [pot] = (await db.query('SELECT id FROM accounts')).values;
    potId = String(pot.id);
    localStorage.setItem('activeAccountId', potId);
    await db.run(`UPDATE accounts SET currency = 'CAD', name = 'Home pot' WHERE id = ?`, [potId]);
    groceriesId = String((await db.query(`SELECT id FROM categories WHERE name = 'Groceries'`)).values[0].id);
    const kittyId = String((await db.query('SELECT id FROM members WHERE is_kitty = 1')).values[0].id);
    for (const [id, type, amount] of [['top-up', 'DEPOSIT', 10000], ['rent', 'EXPENSE', 4000], ['coffee', 'EXPENSE', 450]] as const) {
        await new TransactionRepository(db.asPlugin).create({
            id, account_id: potId, member_id: kittyId, type, amount, description: id,
            date: '2026-12-01', status: 'completed', created_at: STAMP, updated_at: STAMP,
        });
    }
});

afterEach(() => {
    jest.restoreAllMocks();
});

/** The Agent tab or Home's Members block, with Home's total and the header's pot list beside it, all on the app's contexts. */
const App = ({ screen }: { screen: 'Agent' | 'Home' }) => (
    <AccountProvider>
        <ChangeSetProvider>
            <PotSwitcher />
            <KittyBalanceCard />
            {screen === 'Agent' ? <AgentTab /> : <MemberContributionsCard />}
        </ChangeSetProvider>
    </AccountProvider>
);

/** Opens the app on the Agent tab. */
async function openApp() {
    const { rerender } = render(<App screen="Agent" />);
    await waitFor(() => expect(homeBalance()).toBe('CA$55.50'));
    return { goHome: () => rerender(<App screen="Home" />) };
}

const homeBalance = () => screen.getByText('Total Balance').parentElement!.querySelector('h1')!.textContent;

async function savedBalance() {
    return (await db.query('SELECT balance FROM accounts WHERE id = ?', [potId])).values[0].balance;
}

const expense = (amount: number, description: string, categoryId = groceriesId): [string, Record<string, unknown>] =>
    ['createTransactionChangeRequest', { type: 'EXPENSE', amount, description, categoryId }];

/** The AI proposes these changes and asks for approval. */
async function propose(...changes: [string, Record<string, unknown>][]) {
    await act(async () => {
        for (const [toolName, input] of [...changes, ['confirmChangeSet', { title: 'Proposal' }] as const]) {
            await mockChat.onToolCall({ toolCall: { toolName, toolCallId: toolName, input } });
        }
    });
    await screen.findByRole('button', { name: /Approve/ });
}

const approve = () => fireEvent.click(screen.getByRole('button', { name: /Approve/ }));

/** What the AI was told about the user's decision. */
const toldTheAi = () => mockChat.addToolOutput.mock.calls.map(([output]) => output).filter((o) => o.toolCallId === 'confirmChangeSet');

it('approving several changes at once updates the balance on Home and in the pot list', async () => {
    await openApp();
    await propose(
        expense(30, 'Groceries'),
        ['updateTransactionChangeRequest', { transactionId: 'rent', amount: 50 }],
        ['deleteTransactionChangeRequest', { transactionId: 'coffee' }],
    );
    expect(homeBalance()).toBe('CA$55.50');

    approve();

    await waitFor(() => expect(homeBalance()).toBe('CA$20.00'));
    expect(await savedBalance()).toBe(2000);
    expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
    await screen.findByRole('button', { name: /Home pot CA\$20\.00/ });
});

it.each([
    ['fails', () => Promise.reject(new Error('disk I/O error'))],
    ['never finishes', () => new Promise<void>(() => {})],
])('an approval that is saved still counts as approved when the reload %s', async (_, reload) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await openApp();
    await propose(expense(30, 'Groceries'));
    mockReload = jest.fn(reload);

    approve();

    await waitFor(() => expect(toldTheAi()).toHaveLength(1));
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(toldTheAi()[0].output?.success).toBe(true);
    await screen.findByText('The changes you approved are saved.');
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect((await db.query('SELECT status FROM changesets')).values).toEqual([{ status: 'approved' }]);
    expect((await db.query(`SELECT amount FROM transactions WHERE description = 'Groceries'`)).values).toEqual([{ amount: 3000 }]);
});

it('shows category icons on the proposal as icons, and never tells the AI how they are stored', async () => {
    await db.run(`UPDATE categories SET icon = 'lucide:shopping-cart' WHERE id = ?`, [groceriesId]);
    await db.run(`UPDATE accounts SET emoji = 'lucide:house'`);
    await openApp();
    await propose(
        ['getCategories', {}],
        expense(30, 'Loblaws'),
        ['createCategoryChangeRequest', { name: 'Toys', icon: '🧸' }],
        ['createCategoryChangeRequest', { name: 'Parking', icon: 'local_parking' }],
    );

    const groceries = screen.getByText('Loblaws').closest('.rounded-xl')!;
    expect(groceries.querySelector('svg.lucide-shopping-cart')).not.toBeNull();
    expect(screen.getByText('Toys').closest('.flex')?.textContent).toBe('🧸ToysNew category');
    expect(screen.getByText('Parking').closest('.flex')?.textContent).toBe('ParkingNew category');
    expect(document.body.textContent).not.toContain('lucide');
    expect(JSON.stringify(mockChat.addToolOutput.mock.calls)).toContain(groceriesId);
    expect(JSON.stringify(mockChat.addToolOutput.mock.calls)).not.toContain('lucide');
});

it('an approval that fails halfway writes nothing, so Home is still right', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await db.run(`INSERT INTO categories (id, account_id, name, created_at, updated_at) VALUES ('gone', ?, 'Gone', ?, ?)`, [potId, STAMP, STAMP]);
    await openApp();
    await propose(expense(30, 'Groceries'), expense(12, 'Beer', 'gone'));
    await db.run(`DELETE FROM categories WHERE id = 'gone'`); // the second change can no longer be written

    approve();

    await waitFor(() => expect(toldTheAi()).toHaveLength(1));
    expect(toldTheAi()[0].output?.success).toBe(false);
    expect(await savedBalance()).toBe(5550);
    expect(homeBalance()).toBe('CA$55.50');
});

/** A promise and the function that resolves it, to hold something until the test lets it go on. */
function hold() {
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    return { released, release: () => act(async () => release()) };
}

/** Holds the save of the next approval until it is released. */
function holdSave() {
    const { released, release } = hold();
    const save = ChangeSetRepository.prototype.applyChangeSet;
    jest.spyOn(ChangeSetRepository.prototype, 'applyChangeSet').mockImplementation(async function (this: ChangeSetRepository, id) {
        await released;
        return save.call(this, id);
    });
    return release;
}

/** Holds every read of these pots from now on; returns what releases each of them. */
function holdPots(...ids: string[]) {
    const holds = new Map(ids.map((id) => [id, hold()]));
    const read = AccountRepository.prototype.getById;
    jest.spyOn(AccountRepository.prototype, 'getById').mockImplementation(async function (this: AccountRepository, id) {
        const pot = await read.call(this, id);
        await holds.get(id)?.released;
        return pot;
    });
    return ids.map((id) => holds.get(id)!.release);
}

describe("Home's Members block", () => {
    beforeEach(async () => {
        await new MemberRepository(db.asPlugin).create({
            id: 'mina', account_id: potId, name: 'Mina', role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
        });
    });

    const mina = () => screen.getByText('Mina').closest('.gap-3')!.textContent;

    it('shows the saved numbers after an approval, also when it was opened before the save ended', async () => {
        const { goHome } = await openApp();
        await propose(expense(30, 'Groceries'));
        const finishSaving = holdSave();

        approve();
        goHome();
        // Mina is the only member, so all the spending is hers: 44.50, then 74.50.
        await waitFor(() => expect(mina()).toBe('MiMinaLowCA$0.00Needs to top up CA$44.50'));
        expect(homeBalance()).toBe('CA$55.50');
        await finishSaving();

        await waitFor(() => expect(mina()).toBe('MiMinaLowCA$0.00Needs to top up CA$74.50'));
        expect(homeBalance()).toBe('CA$25.50');
    });
});

describe('a user who switches pots while an approval is being saved stays on the new pot', () => {
    let tripId: string;

    beforeEach(async () => {
        tripId = (await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'CAD' })).accountId;
    });

    async function switchToTrip() {
        fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Trip/ }));
    }

    const tripIsOpen = () => waitFor(() => expect(homeBalance()).toBe('CA$0.00'));

    /** Trip is still open once everything has settled, and the approved change is in the pot list. */
    async function expectTripStaysOpen() {
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(homeBalance()).toBe('CA$0.00');
        expect(localStorage.getItem('activeAccountId')).toBe(tripId);
        fireEvent.click(screen.getByRole('button', { name: /Current Pot Trip/ }));
        await screen.findByRole('button', { name: /Home pot CA\$25\.50/ });
    }

    it('when the new pot is open before the save ends', async () => {
        await openApp();
        await propose(expense(30, 'Groceries'));
        const finishSaving = holdSave();

        approve();
        await switchToTrip();
        await tripIsOpen();
        await finishSaving();

        await expectTripStaysOpen();
    });

    it('when the new pot is still loading as the save ends', async () => {
        await openApp();
        await propose(expense(30, 'Groceries'));
        const finishSaving = holdSave();
        const [finishLoadingTrip, finishLoadingHome] = holdPots(tripId, potId);

        approve();
        await switchToTrip();
        await finishSaving();
        await finishLoadingTrip();
        await tripIsOpen();
        await finishLoadingHome(); // a reload of the old pot would end last

        await expectTripStaysOpen();
    });

    it('when the old pot is already being reloaded as they switch', async () => {
        await openApp();
        await propose(expense(30, 'Groceries'));
        const [finishLoadingHome] = holdPots(potId);

        approve();
        await waitFor(() => expect(toldTheAi()).toHaveLength(1));
        await switchToTrip();
        await tripIsOpen();
        await finishLoadingHome();

        await expectTripStaysOpen();
    });

    it('when they left the Agent tab first', async () => {
        const { goHome } = await openApp();
        await propose(expense(30, 'Groceries'));
        const finishSaving = holdSave();

        approve();
        goHome();
        await switchToTrip();
        await tripIsOpen();
        await finishSaving();

        await expectTripStaysOpen();
    });
});
