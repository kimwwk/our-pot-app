/**
 * The user decides on an AI proposal once: only the first tap on Approve,
 * Discard or Request Changes counts, however quickly another one follows.
 * The money is written once, and the AI is told what really happened. If it
 * heard that a saved approval failed, it could propose the same entry again.
 *
 * Only the AI's side of the chat is replaced. The Agent tab with its card, the
 * account and proposal contexts and the SQLite database are the real ones.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider } from '@/lib/data/contexts/ChangeSetContext';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';

type ToolCall = { toolName: string; toolCallId: string; input: Record<string, unknown> };
type ToolOutput = {
    toolCallId: string;
    output?: { success: boolean; entityId?: string; message?: string; rejected?: boolean; feedback?: string; error?: string };
};

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));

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

/** What the user does as the nth database call from now starts (`callsLeft` counts down to it). */
let during: { callsLeft: number; tap: () => void } | null = null;

/** The database as on a phone: it handles one call at a time, and each takes a moment. */
function phoneDatabase(real: NodeSQLiteConnection) {
    let last: Promise<unknown> = Promise.resolve();
    const oneAtATime = <A extends unknown[], R>(method: (...args: A) => Promise<R>) => (...args: A) => {
        const result = last.then(async () => {
            if (during && --during.callsLeft === 0) during.tap();
            await new Promise((resolve) => setTimeout(resolve, 2));
            return method.apply(real, args);
        });
        last = result.catch(() => {});
        return result;
    };
    return { query: oneAtATime(real.query), run: oneAtATime(real.run), executeSet: oneAtATime(real.executeSet) };
}

/** The database calls of one approval: read the proposal, read its changes, mark it as executing, save it all. */
const CALLS_OF_A_SAVE = 4;

let db: NodeSQLiteConnection;
let groceriesId: string;

beforeEach(async () => {
    silenceAppLogs();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    window.scrollTo = jest.fn(); // the card's animation calls it; jsdom has none
    localStorage.clear();
    during = null;
    mockChat.addToolOutput.mockClear();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = phoneDatabase(db);
    groceriesId = String((await db.query(`SELECT id FROM categories WHERE name = 'Groceries'`)).values[0].id);
});

afterEach(() => {
    jest.restoreAllMocks();
});

const App = ({ tab }: { tab: 'Agent' | 'Home' }) => (
    <AccountProvider>
        <ChangeSetProvider>{tab === 'Agent' ? <AgentTab /> : null}</ChangeSetProvider>
    </AccountProvider>
);

const card = () => screen.findByRole('button', { name: /Approve/ });

/** The AI makes these tool calls and asks for approval, and the card comes up. */
async function propose(...changes: [string, Record<string, unknown>][]) {
    await act(async () => {
        for (const [toolName, input] of [...changes, ['confirmChangeSet', { title: 'Proposal' }] as const]) {
            await mockChat.onToolCall({ toolCall: { toolName, toolCallId: toolName, input } });
        }
    });
    await card();
}

const expense = (amount: number, description: string, categoryId = groceriesId): [string, Record<string, unknown>] =>
    ['createTransactionChangeRequest', { type: 'EXPENSE', amount, description, categoryId }];

/** Opens the Agent tab with a $30 expense on the card. */
async function openWithProposal() {
    const { rerender } = render(<App tab="Agent" />);
    await screen.findByPlaceholderText(/Paste notes/);
    await propose(expense(30, 'Groceries'));
    return { goTo: (tab: 'Agent' | 'Home') => rerender(<App tab={tab} />) };
}

/** Each way to decide. Returns the last tap, with everything before it already done. */
const DECISIONS = {
    Approve: () => button(/Approve/),
    Discard: () => button('Reject this suggestion'),
    'Request Changes': () => {
        fireEvent.click(screen.getByRole('button', { name: /Request Changes/ }));
        fireEvent.change(screen.getByPlaceholderText('Tell the AI what to change...'), { target: { value: 'It was 35' } });
        return button('Send');
    },
};
type Decision = keyof typeof DECISIONS;

function button(name: string | RegExp) {
    const element = screen.getByRole('button', { name });
    return () => { fireEvent.click(element); };
}

/** What the AI was told about the user's decisions. */
const toldTheAi = () => mockChat.addToolOutput.mock.calls.map(([output]) => output)
    .filter((o) => o.toolCallId === 'confirmChangeSet').map((o) => o.output);

/** Waits for the decision to reach the AI, and for anything a second tap started. */
async function settle() {
    await waitFor(() => expect(toldTheAi()).not.toHaveLength(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
}

const rows = async (sql: string) => (await db.query(sql)).values;

async function expectSavedOnce() {
    expect(await rows('SELECT description, amount FROM transactions')).toEqual([{ description: 'Groceries', amount: 3000 }]);
    expect(await rows('SELECT balance FROM accounts')).toEqual([{ balance: -3000 }]);
    expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    expect(await rows('SELECT status FROM changesets')).toEqual([{ status: 'approved' }]);
    expect(toldTheAi()).toEqual([{ success: true, message: expect.stringContaining('approved and applied successfully') }]);
    await screen.findByText('The changes you approved are saved.');
}

describe.each(Object.keys(DECISIONS) as Decision[])('Approve, then %s before the approval is saved', (second) => {
    it('in the same moment: it is saved once, and the AI is told it was approved', async () => {
        await openWithProposal();
        const tapSecond = DECISIONS[second]();

        act(() => {
            button(/Approve/)();
            tapSecond();
        });
        await settle();

        await expectSavedOnce();
    });

    it.each(Array.from({ length: CALLS_OF_A_SAVE }, (_, i) => i + 1))('during database call %i of the save: the same', async (nth) => {
        await openWithProposal();
        during = { callsLeft: nth, tap: DECISIONS[second]() };

        button(/Approve/)();
        await settle();

        expect(during.callsLeft).toBeLessThanOrEqual(0);
        await expectSavedOnce();
    });

    it('after leaving the Agent tab and coming back during the save: the same', async () => {
        const { goTo } = await openWithProposal();
        during = {
            callsLeft: CALLS_OF_A_SAVE,
            tap: () => {
                goTo('Home');
                goTo('Agent');
                // Approve comes back only once the card has read the records: after this save.
                if (second === 'Approve') expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
                // The other two are there, but do nothing while it is being saved.
                else {
                    const name = { Discard: 'Reject this suggestion', 'Request Changes': /Request Changes/ }[second];
                    expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(true);
                    button(name)();
                }
            },
        };

        button(/Approve/)();
        await settle();

        expect(during.callsLeft).toBeLessThanOrEqual(0);
        await expectSavedOnce();
    });
});

it.each([
    ['Discard', { success: false, rejected: true, message: expect.any(String) }, null],
    ['Request Changes', { success: false, feedback: expect.stringContaining('It was 35') }, 'It was 35'],
] as [Decision, object, string | null][])('%s, then Approve in the same moment: no money is saved, and the AI is told the first', async (first, told, reason) => {
    await openWithProposal();
    const tapFirst = DECISIONS[first]();
    const approve = button(/Approve/);

    act(() => {
        tapFirst();
        approve();
    });
    await settle();

    expect(toldTheAi()).toEqual([told]);
    expect(await rows('SELECT * FROM transactions')).toEqual([]);
    expect(await rows('SELECT status, rejection_reason FROM changesets')).toEqual([{ status: 'rejected', rejection_reason: reason }]);
});

it('after a double tap, the next proposal holds only the new change', async () => {
    await openWithProposal();
    act(() => {
        button(/Approve/)();
        button(/Approve/)();
    });
    await settle();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100))); // the proposal is cleared

    await propose(expense(12, 'Beer'));
    await screen.findByText('1 change');
    button(/Approve/)();

    await waitFor(() => expect(toldTheAi()).toHaveLength(2));
    expect(toldTheAi()[1]?.success).toBe(true);
    expect(await rows('SELECT description, amount FROM transactions ORDER BY amount')).toEqual([
        { description: 'Beer', amount: 1200 }, { description: 'Groceries', amount: 3000 },
    ]);
});

it.each([1, 2])('an approval that really fails (%i taps) is reported once as failed, and the corrected proposal can be approved', async (taps) => {
    await db.run(`INSERT INTO categories (id, account_id, name, created_at, updated_at)
        SELECT 'gone', id, 'Gone', created_at, updated_at FROM accounts`);
    render(<App tab="Agent" />);
    await screen.findByPlaceholderText(/Paste notes/);
    await propose(expense(30, 'Groceries'), expense(12, 'Beer', 'gone'));
    const beerId = mockChat.addToolOutput.mock.calls[1][0].output?.entityId;
    await db.run(`DELETE FROM categories WHERE id = 'gone'`); // the beer can no longer be written

    act(() => { for (let i = 0; i < taps; i++) button(/Approve/)(); });
    await settle();

    expect(toldTheAi()).toEqual([{ success: false, error: expect.stringContaining('Execution failed') }]);
    expect(await rows('SELECT * FROM transactions')).toEqual([]);
    expect(await rows('SELECT status FROM changesets')).toEqual([{ status: 'execution_failed' }]);

    // The AI moves the beer to a category that exists, and the user approves again.
    await propose(['updateTransactionChangeRequest', { transactionId: beerId, categoryId: groceriesId }]);
    button(/Approve/)();
    await waitFor(() => expect(toldTheAi()).toHaveLength(2));

    expect(toldTheAi()[1]?.success).toBe(true);
    expect(await rows('SELECT description, amount FROM transactions ORDER BY amount')).toEqual([
        { description: 'Beer', amount: 1200 }, { description: 'Groceries', amount: 3000 },
    ]);
    expect(await rows('SELECT status FROM changesets ORDER BY proposed_at')).toEqual([{ status: 'execution_failed' }, { status: 'approved' }]);
});
