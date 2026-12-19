/**
 * After the user approves an AI proposal, the balances on screen are the saved
 * ones: Home's Total Balance and the pot list in the header.
 *
 * Only the AI's side of the chat is replaced. The Agent tab with its Approve
 * button, the account and proposal contexts, Home's balance card and the SQLite
 * database are the real ones.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { KittyBalanceCard } from '@/components/features/dashboard/KittyBalanceCard';
import { PotSwitcher } from '@/components/common/PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider } from '@/lib/data/contexts/ChangeSetContext';
import { ChangeSetRepository } from '@/lib/data/repositories/ChangeSetRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { createPot } from '@/lib/data/actions/createPot';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';

type ToolCall = { toolName: string; toolCallId: string; input: Record<string, unknown> };
type ToolOutput = { toolCallId: string; output?: { success: boolean } };

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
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
    useChat: ({ onToolCall }: { onToolCall: typeof mockChat.onToolCall }) => {
        mockChat.onToolCall = onToolCall;
        return { messages: [], sendMessage: jest.fn(), addToolOutput: mockChat.addToolOutput, status: 'ready', error: undefined };
    },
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

/** The Agent tab, with Home's balance and the header's pot list beside it, all on the app's contexts. */
async function openApp() {
    render(
        <AccountProvider>
            <ChangeSetProvider>
                <PotSwitcher />
                <KittyBalanceCard />
                <AgentTab />
            </ChangeSetProvider>
        </AccountProvider>
    );
    await waitFor(() => expect(homeBalance()).toBe('$55.50'));
}

const homeBalance = () => screen.getByRole('heading', { level: 1 }).textContent;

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
    expect(homeBalance()).toBe('$55.50');

    approve();

    await waitFor(() => expect(homeBalance()).toBe('$20.00'));
    expect(await savedBalance()).toBe(2000);
    expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
    await screen.findByRole('button', { name: /Home pot \$20\.00/ });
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
    await screen.findByText('Changes applied successfully');
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect((await db.query('SELECT status FROM changesets')).values).toEqual([{ status: 'approved' }]);
    expect((await db.query(`SELECT amount FROM transactions WHERE description = 'Groceries'`)).values).toEqual([{ amount: 3000 }]);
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
    expect(homeBalance()).toBe('$55.50');
});

it('switching pots while an approval is being saved stays on the new pot, and the pot list shows the saved balance', async () => {
    await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'CAD' });
    await openApp();
    await propose(expense(30, 'Groceries'));
    const save = ChangeSetRepository.prototype.applyChangeSet;
    let finishSaving = () => {};
    const userHasSwitched = new Promise<void>((resolve) => { finishSaving = resolve; });
    jest.spyOn(ChangeSetRepository.prototype, 'applyChangeSet').mockImplementation(async function (this: ChangeSetRepository, id) {
        await userHasSwitched;
        return save.call(this, id);
    });

    approve();
    fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Trip/ }));
    await waitFor(() => expect(homeBalance()).toBe('$0.00'));
    await act(async () => finishSaving());

    await waitFor(() => expect(toldTheAi()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
    await screen.findByRole('button', { name: /Home pot \$25\.50/ });
    expect(homeBalance()).toBe('$0.00');
});
