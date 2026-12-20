/**
 * The proposal card shows what approving will do, from the phone's own records,
 * and approving does just that: also when the entry was changed or deleted
 * after the AI suggested something.
 *
 * Only the AI's side of the chat is replaced. The Agent tab with its card, the
 * account and proposal contexts and the SQLite database are the real ones.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { PotSwitcher } from '@/components/common/PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider } from '@/lib/data/contexts/ChangeSetContext';
import { createPot } from '@/lib/data/actions/createPot';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';
import { reviewProposal } from '@/lib/data/proposal-review';
import { CategoryRepository } from '@/lib/data/repositories/CategoryRepository';
import { ChangeSetRepository } from '@/lib/data/repositories/ChangeSetRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';

type ToolCall = { toolName: string; toolCallId: string; input: Record<string, unknown> };
type ToolOutput = { toolCallId: string; state?: string; errorText?: string; output?: { success: boolean; entityId?: string; message?: string; error?: string } };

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

/** Only the date is replaced: it is always Saturday 19 December 2026. */
const REAL_TIMERS = [
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick',
    'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime',
] as const;

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let transactions: TransactionRepository;
let potId: string;
let categoryIds: Record<string, string>;

beforeEach(async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 19, 12), doNotFake: [...REAL_TIMERS] });
    silenceAppLogs();
    window.scrollTo = jest.fn(); // the card's animation calls it; jsdom has none
    localStorage.clear();
    mockChat.addToolOutput.mockClear();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    await db.run(`UPDATE accounts SET currency = 'GBP'`);
    potId = String((await rows('SELECT id FROM accounts'))[0].id);
    const kittyId = String((await rows('SELECT id FROM members WHERE is_kitty = 1'))[0].id);
    categoryIds = Object.fromEntries((await rows('SELECT id, name FROM categories')).map((c) => [c.name, c.id]));
    for (const [id, name] of [['ken', 'Ken'], ['mina', 'Mina']]) {
        await new MemberRepository(db.asPlugin).create({ id, account_id: potId, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP });
    }
    transactions = new TransactionRepository(db.asPlugin);
    const entry = { account_id: potId, type: 'EXPENSE' as const, status: 'completed' as const, created_at: STAMP, updated_at: STAMP };
    await transactions.create({ ...entry, id: 'coffee', member_id: kittyId, category_id: categoryIds['Dining Out'], amount: 450, merchant: 'Coffee', description: 'Coffee', date: '2026-12-18' });
    await transactions.create({ ...entry, id: 'cinema', member_id: 'mina', category_id: categoryIds.Entertainment, amount: 2800, description: 'Cinema tickets', date: '2026-12-14', status: 'pending_reimbursement' });
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

const rows = async (sql: string) => (await db.query(sql)).values;
const saved = async (id: string) => (await transactions.getById(id))!;

const App = ({ tab }: { tab: 'Agent' | 'Activity' }) => (
    <AccountProvider>
        <ChangeSetProvider>
            <PotSwitcher />
            {tab === 'Agent' ? <AgentTab /> : null}
        </ChangeSetProvider>
    </AccountProvider>
);

type Call = [string, Record<string, unknown>];
const add = (input: Record<string, unknown>): Call => ['createTransactionChangeRequest', { type: 'EXPENSE', ...input }];
const change = (transactionId: string, input: Record<string, unknown>): Call => ['updateTransactionChangeRequest', { transactionId, ...input }];
const remove = (transactionId: string): Call => ['deleteTransactionChangeRequest', { transactionId }];

async function aiCalls(...calls: Call[]) {
    await act(async () => {
        for (const [toolName, input] of calls) await mockChat.onToolCall({ toolCall: { toolName, toolCallId: toolName, input } });
    });
}

/** The AI suggests these changes, and the card comes up. */
async function propose(...calls: Call[]) {
    const { rerender } = render(<App tab="Agent" />);
    await screen.findByPlaceholderText(/Paste notes/);
    await aiCalls(...calls, ['confirmChangeSet', { title: 'What the AI calls it' }]);
    await entries();
    return {
        /** The user leaves the card, does something in another tab, and comes back to it. */
        async meanwhile(inAnotherTab: () => Promise<unknown>) {
            rerender(<App tab="Activity" />);
            await inAnotherTab();
            rerender(<App tab="Agent" />);
            await entries();
        },
    };
}

/** The entries on the card, once they are there. */
const entries = () => screen.findAllByRole('listitem');

/** What a screen reader reads out for each entry. */
async function sentences() {
    return (await entries()).map((item) => {
        const read = [...item.children].filter((child) => child.getAttribute('aria-hidden') !== 'true');
        expect(read).toHaveLength(1);
        return read[0].textContent;
    });
}

/** The fields an entry shows as changing: label, old value, new value. */
const changedFields = (item: HTMLElement) => [...item.querySelectorAll('p.line-through')].map((old) => {
    const field = old.parentElement!.parentElement!;
    return [...field.querySelectorAll('p')].map((p) => p.textContent);
});

const approveButton = () => screen.queryByRole('button', { name: /Approve/ });
const toldTheAi = () => mockChat.addToolOutput.mock.calls.map(([output]) => output).filter((o) => o.toolCallId === 'confirmChangeSet').map((o) => o.output);

async function approve() {
    fireEvent.click(approveButton()!);
    await screen.findByText('Changes applied successfully');
}

describe('the card says what approving will do', () => {
    it('a new entry: with its date and who paid', async () => {
        await propose(add({ amount: 45.5, merchant: 'Loblaws', description: 'Loblaws', categoryId: categoryIds.Groceries, memberId: 'ken', date: '2026-12-18' }));

        expect(await sentences()).toEqual(['Will be added: Loblaws, £45.50, Yesterday 18 Dec, Groceries, paid by Ken, pot will reimburse.']);
        for (const words of ['Will be added', 'Loblaws', '£45.50', 'Yesterday, 18 Dec', 'Groceries', 'Paid by Ken · Pot will reimburse']) {
            screen.getByText(words);
        }
    });

    it('a new entry without a date: today, and the shop as well as what it was for', async () => {
        await propose(add({ amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: categoryIds['Dining Out'] }));

        expect(await sentences()).toEqual(['Will be added: Noodle Bar, Lunch, £25.00, Today 19 Dec, Dining Out, paid by The Pot.']);
    });

    it('an edit: the entry as it is now, and only the field that changes with its old and new value', async () => {
        await propose(change('coffee', { amount: 5.5 }));

        expect(await sentences()).toEqual(['Will be changed: Coffee, £4.50, Yesterday 18 Dec, Dining Out, paid by The Pot; amount from £4.50 to £5.50.']);
        const [item] = await entries();
        expect(changedFields(item)).toEqual([['Amount', '£4.50', '£5.50']]);
        within(item).getByText('Will be changed');
        expect(item.textContent).not.toMatch(/Uncategorized|Transaction/);
    });

    it('an edit that repeats what stays the same: only what is different', async () => {
        await propose(change('coffee', {
            amount: 4.5, merchant: 'Blue Bottle', description: 'Blue Bottle', categoryId: categoryIds.Groceries, memberId: 'ken', date: '2026-12-16',
        }));

        expect(changedFields((await entries())[0])).toEqual([
            ['Name', 'Coffee', 'Blue Bottle'],
            ['Date', 'Yesterday, 18 Dec', 'Wed, 16 Dec'],
            ['Category', 'Dining Out', 'Groceries'],
            ['Paid by', 'The Pot', 'Ken'],
        ]);
        expect((await sentences())[0]).toMatch(
            /; name from Coffee to Blue Bottle, date from Yesterday 18 Dec to Wed 16 Dec, category from Dining Out to Groceries, paid by Ken instead of The Pot\.$/
        );
    });

    it('an edit of the description only: the name in the activity list stays, and the card says so', async () => {
        await propose(change('coffee', { description: 'Coffee with Amy' }));

        expect(changedFields((await entries())[0])).toEqual([['Description', 'Coffee', 'Coffee with Amy']]);
    });

    it('a deletion: the whole entry, and plainly that it will be deleted', async () => {
        await propose(remove('cinema'));

        expect(await sentences()).toEqual(['Will be deleted: Cinema tickets, £28.00, Mon 14 Dec, Entertainment, paid by Mina, not paid back yet.']);
        for (const words of ['Will be deleted', 'Cinema tickets', '£28.00', 'Mon, 14 Dec', 'Entertainment', 'Paid by Mina · Not paid back yet']) {
            screen.getByText(words);
        }
    });

    it('money put into the pot: who put it in', async () => {
        await transactions.create({ ...(await saved('coffee')), id: 'top-up', type: 'DEPOSIT', category_id: undefined, member_id: 'mina', merchant: undefined, description: 'Contribution from Mina', amount: 10000 });
        await propose(remove('top-up'));

        expect(await sentences()).toEqual(['Will be deleted: Contribution from Mina, £100.00, Yesterday 18 Dec, No category, put in by Mina.']);
    });

    it('a new category first, and by name on the entries that go into it', async () => {
        render(<App tab="Agent" />);
        await screen.findByPlaceholderText(/Paste notes/);
        await aiCalls(add({ amount: 12, description: 'Blocks', categoryId: categoryIds.Groceries }), ['createCategoryChangeRequest', { name: 'Toys', icon: '🧸' }]);
        const [blocks, toys] = mockChat.addToolOutput.mock.calls.map(([{ output }]) => output!.entityId!);
        await aiCalls(change(blocks, { categoryId: toys }), ['confirmChangeSet', { title: 'Toys' }]);

        expect(await sentences()).toEqual([
            'Will be added: new category Toys.',
            'Will be added: Blocks, £12.00, Today 19 Dec, Toys (new category), paid by The Pot.',
        ]);
        await approve();
        expect((await rows(`SELECT c.name FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.description = 'Blocks'`))).toEqual([{ name: 'Toys' }]);
    });

    it('a category the user approved earlier, by the id it had in that proposal: not a change', async () => {
        render(<App tab="Agent" />);
        await screen.findByPlaceholderText(/Paste notes/);
        await aiCalls(['createCategoryChangeRequest', { name: 'Toys', icon: '🧸' }]);
        const toys = mockChat.addToolOutput.mock.calls[0][0].output!.entityId!;
        await aiCalls(change('coffee', { categoryId: toys }), ['confirmChangeSet', { title: 'Toys' }]);
        await entries();
        await approve();
        await screen.findByText('Parsed entries will appear here for review', {}, { timeout: 3000 }); // the proposal is cleared

        await aiCalls(change('coffee', { categoryId: toys, amount: 5.5 }), ['confirmChangeSet', { title: 'Toys again' }]);

        expect(await sentences()).toEqual(['Will be changed: Coffee, £4.50, Yesterday 18 Dec, Toys, paid by The Pot; amount from £4.50 to £5.50.']);
    });

    it('a category or person that was removed keeps its name', async () => {
        await new CategoryRepository(db.asPlugin).softDelete(categoryIds.Entertainment);
        await new MemberRepository(db.asPlugin).softDelete('mina');
        await propose(remove('cinema'));

        expect(await sentences()).toEqual([
            'Will be deleted: Cinema tickets, £28.00, Mon 14 Dec, Entertainment (deleted), paid by Mina (no longer in this pot), not paid back yet.',
        ]);
    });

    it('after switching to another pot: still the right currency, and which pot the entry is in', async () => {
        await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
        await db.run(`UPDATE accounts SET name = 'Home' WHERE id = ?`, [potId]);
        await propose(change('coffee', { amount: 5.5 }));

        fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Trip/ }));

        await screen.findByText('In another pot: Home');
        expect(await sentences()).toEqual([
            'Will be changed: Coffee, £4.50, Yesterday 18 Dec, Dining Out, paid by The Pot, in another pot, Home; amount from £4.50 to £5.50.',
        ]);
    });

    it('covers everything the AI can do: it cannot change categories, members or pots', async () => {
        render(<App tab="Agent" />);
        await screen.findByPlaceholderText(/Paste notes/);
        const refused: Call[] = [
            ['updateCategoryChangeRequest', { categoryId: categoryIds.Groceries, name: 'Food' }],
            ['deleteCategoryChangeRequest', { categoryId: categoryIds.Groceries }],
            ['createMemberChangeRequest', { name: 'Eve' }],
            ['updateMemberChangeRequest', { memberId: 'ken', name: 'Kenneth' }],
            ['deleteMemberChangeRequest', { memberId: 'ken' }],
            ['createAccountChangeRequest', { name: 'Trip' }],
            ['updateAccountChangeRequest', { accountId: potId, name: 'Ours' }],
            ['deleteAccountChangeRequest', { accountId: potId }],
        ];

        await aiCalls(...refused, ['confirmChangeSet', { title: 'Nothing' }]);

        expect(mockChat.addToolOutput.mock.calls.map(([o]) => [o.toolCallId, o.state])).toEqual(
            [...refused.map(([name]) => [name, 'output-error']), ['confirmChangeSet', 'output-error']]
        );
        expect(screen.queryByRole('listitem')).toBeNull();
    });
});

const CHANGED_SINCE = 'This entry was changed after the AI suggested this. You see it as it is now.';

describe('an entry the user changed after the AI suggested something', () => {
    it('an edit: the card says so, starts from the entry as it is now, and approving writes only what it shows', async () => {
        const { meanwhile } = await propose(change('coffee', { amount: 5.5 }));

        await meanwhile(() => transactions.update('coffee', { amount: 600, date: '2026-12-17' }));

        expect(await sentences()).toEqual([
            `Will be changed: Coffee, £6.00, Thu 17 Dec, Dining Out, paid by The Pot; amount from £6.00 to £5.50. ${CHANGED_SINCE}`,
        ]);
        screen.getByText(CHANGED_SINCE);
        await approve();
        expect(await saved('coffee')).toMatchObject({ amount: 550, date: '2026-12-17', description: 'Coffee', deleted_at: null });
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('a deletion: the card shows what the entry has become before the user lets it go', async () => {
        const { meanwhile } = await propose(remove('coffee'));

        await meanwhile(() => transactions.update('coffee', { amount: 60000, merchant: 'Rent', description: 'Rent' }));

        expect(await sentences()).toEqual([`Will be deleted: Rent, £600.00, Yesterday 18 Dec, Dining Out, paid by The Pot. ${CHANGED_SINCE}`]);
    });

    it('an edit the user already made: nothing to approve', async () => {
        const { meanwhile } = await propose(change('coffee', { amount: 5.5 }));

        await meanwhile(() => transactions.update('coffee', { amount: 550 }));

        expect(await sentences()).toEqual([
            'Nothing will change: Coffee, £5.50, Yesterday 18 Dec, Dining Out, paid by The Pot. This entry is already like this.',
        ]);
        expect(approveButton()).toBeNull();
    });

    it('and then the AI suggests something else for it: the card no longer says it was changed since', async () => {
        const { meanwhile } = await propose(change('coffee', { amount: 5.5 }));
        await meanwhile(() => transactions.update('coffee', { amount: 600 }));
        screen.getByText(CHANGED_SINCE);

        fireEvent.click(screen.getByRole('button', { name: /Request Changes/ }));
        fireEvent.change(screen.getByPlaceholderText('Tell the AI what to change...'), { target: { value: 'Make it 5.80' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());
        await aiCalls(change('coffee', { amount: 5.8 }), ['confirmChangeSet', { title: 'Coffee again' }]);

        expect(await sentences()).toEqual(['Will be changed: Coffee, £6.00, Yesterday 18 Dec, Dining Out, paid by The Pot; amount from £6.00 to £5.80.']);
    });

    // Everything the card shows of an entry, changed one at a time.
    it.each<[string, () => string | number | Promise<string>]>([
        ['account_id', async () => (await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'GBP' })).accountId],
        ['type', () => 'DEPOSIT'],
        ['amount', () => 600],
        ['merchant', () => 'Tea'],
        ['description', () => 'Tea'],
        ['category_id', () => categoryIds.Groceries],
        ['member_id', () => 'ken'],
        ['date', () => '2026-12-17'],
        ['status', () => 'reimbursed'],
    ])('only its %s, just before the user taps Approve: the entry is not deleted', async (field, other) => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const value = await other();
        await propose(remove('coffee'));
        await db.run(`UPDATE transactions SET ${field} = ? WHERE id = 'coffee'`, [value]);

        fireEvent.click(approveButton()!);

        await waitFor(() => expect(toldTheAi()).toEqual([{ success: false, error: expect.stringContaining('modified by another operation') }]));
        expect(await saved('coffee')).toMatchObject({ [field]: value, deleted_at: null });
    });

    it('in the moment between seeing the card and tapping Approve: nothing is written, and the AI is told', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await propose(change('coffee', { amount: 5.5 }), remove('cinema'), add({ amount: 8, description: 'Milk', categoryId: categoryIds.Groceries }));
        await transactions.update('coffee', { amount: 600 });

        fireEvent.click(approveButton()!);

        await waitFor(() => expect(toldTheAi()).toEqual([{ success: false, error: expect.stringContaining('modified by another operation') }]));
        expect((await saved('coffee')).amount).toBe(600);
        expect((await saved('cinema')).deleted_at).toBeNull();
        expect(await rows(`SELECT id FROM transactions WHERE description = 'Milk'`)).toEqual([]);
        expect(await rows('SELECT status FROM changesets')).toEqual([{ status: 'execution_failed' }]);
    });
});

describe('an entry the user deleted after the AI suggested something', () => {
    it.each([['an edit', change('coffee', { amount: 5.5 })], ['a deletion', remove('coffee')]])('%s: nothing to approve, and Close writes nothing', async (_, call) => {
        const { meanwhile } = await propose(call);
        await meanwhile(() => transactions.softDelete('coffee'));
        const before = await rows('SELECT * FROM transactions');

        expect(await sentences()).toEqual([
            'Nothing will change: Coffee, £4.50, Yesterday 18 Dec, Dining Out, paid by The Pot. This entry is already deleted.',
        ]);
        expect(approveButton()).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());
        expect(await rows('SELECT * FROM transactions')).toEqual(before);
        // The user did not turn the suggestion down: there was nothing left of it.
        expect(toldTheAi()).toEqual([{ success: false, message: expect.stringContaining('nothing was left to change') }]);
        expect(await rows('SELECT status FROM changesets')).toEqual([{ status: 'rejected' }]);
    });

    it('next to another change: approving does only the other one, and the AI is told which one did nothing', async () => {
        render(<App tab="Agent" />);
        await screen.findByPlaceholderText(/Paste notes/);
        await aiCalls(change('coffee', { amount: 5.5 }), remove('cinema'));
        await transactions.softDelete('coffee');
        await aiCalls(['confirmChangeSet', { title: 'Coffee and cinema' }]);

        expect((await sentences()).map((sentence) => sentence!.split(':')[0])).toEqual(['Nothing will change', 'Will be deleted']);
        await approve();

        expect((await saved('coffee')).amount).toBe(450);
        expect((await saved('cinema')).deleted_at).toBeTruthy();
        expect(toldTheAi()).toEqual([{ success: true, message: expect.stringMatching(/already deleted, so their changes did nothing: coffee$/) }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('that never existed: the card says it is not in the records', async () => {
        await propose(remove('made-up'));

        expect(await sentences()).toEqual(['Nothing will change. This entry is not in your records.']);
        expect(approveButton()).toBeNull();
    });
});

it('a card left open past midnight: what was "Today" is now "Yesterday"', async () => {
    const timers = jest.spyOn(globalThis, 'setInterval');
    await propose(add({ amount: 8, description: 'Milk', categoryId: categoryIds.Groceries }));
    expect(await sentences()).toEqual([expect.stringContaining('Milk, £8.00, Today 19 Dec')]);

    jest.setSystemTime(new Date(2026, 11, 20, 0, 0, 30));
    const everyMinute = timers.mock.calls.find(([, delay]) => delay === 60_000)![0] as () => void;
    act(() => everyMinute());

    await screen.findByText('Yesterday, 19 Dec');
    expect(await sentences()).toEqual([expect.stringContaining('Milk, £8.00, Yesterday 19 Dec')]);
    await approve();
    expect(await rows(`SELECT date FROM transactions WHERE description = 'Milk'`)).toEqual([{ date: '2026-12-19' }]);
});

it('when the records cannot be read, there is no Approve button', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    render(<App tab="Agent" />);
    await screen.findByPlaceholderText(/Paste notes/);
    await aiCalls(remove('coffee'));
    jest.spyOn(TransactionRepository.prototype, 'getById').mockRejectedValue(new Error('disk I/O error'));
    await aiCalls(['confirmChangeSet', { title: 'No coffee' }]);

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't read your records");
    expect(approveButton()).toBeNull();
});

describe('a proposal the user has decided on, read again from the database later', () => {
    /** The kept proposal, described without looking at what its entries are now. */
    async function readLater() {
        const repo = new ChangeSetRepository(db.asPlugin);
        const requests = await repo.getRequests(String((await rows('SELECT id FROM changesets'))[0].id));
        const { changes } = await reviewProposal(db.asPlugin, requests.map((r) => ({
            id: r.id, operationType: r.operation_type, entityType: r.entity_type, entityId: r.entity_id ?? null,
            currentData: r.current_data ? JSON.parse(r.current_data) : null, proposedData: r.proposed_data ? JSON.parse(r.proposed_data) : null,
            executionOrder: r.execution_order, createdAt: r.created_at,
        })), potId, { decided: true });
        return changes.map((c) => c.sentence);
    }

    /** Everything it was about changes again, or goes. */
    async function recordsMoveOn() {
        await transactions.update('coffee', { amount: 9999, merchant: 'Tea', description: 'Tea', date: '2026-12-02' });
        await db.run(`UPDATE transactions SET amount = 1, description = 'Something else' WHERE id = 'cinema'`);
        await db.run(`UPDATE transactions SET deleted_at = ? WHERE description = 'Milk'`, [STAMP]);
    }

    const everything = (): Call[] => [
        change('coffee', { amount: 5.5 }), remove('cinema'), add({ amount: 8, description: 'Milk', categoryId: categoryIds.Groceries }),
    ];

    it('approved: it still says what the user saw, also when the entry had changed before they approved', async () => {
        const { meanwhile } = await propose(...everything());
        await meanwhile(() => transactions.update('coffee', { amount: 600 }));
        const seen = (await sentences()).map((sentence) => sentence!.replace(` ${CHANGED_SINCE}`, ''));
        expect(seen[0]).toContain('amount from £6.00 to £5.50');
        await approve();

        await recordsMoveOn();

        expect(await readLater()).toEqual(seen);
    });

    it('thrown away: it still says what the user saw', async () => {
        await propose(...everything());
        const seen = await sentences();
        fireEvent.click(screen.getByRole('button', { name: 'Reject this suggestion' }));
        await waitFor(async () => expect(await rows('SELECT status FROM changesets')).toEqual([{ status: 'rejected' }]));

        await recordsMoveOn();

        expect(await readLater()).toEqual(seen);
    });
});
