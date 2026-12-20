/**
 * The user can leave the Agent tab while the AI works or a card waits, and come
 * back: the AI still hears what they decide, and goes on from there.
 *
 * The AI SDK is the real one and only the answers of the AI API are scripted, so
 * `ai.requests` is what the AI really gets. The Agent tab, the account and
 * proposal contexts and the SQLite database are the real ones too.
 */
import './helpers/web-streams';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { PotSwitcher } from '@/components/common/PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider } from '@/lib/data/contexts/ChangeSetContext';
import { createPot } from '@/lib/data/actions/createPot';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';
import { ScriptedAi, calls, says, type Call } from './helpers/scripted-ai';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
const mockApp: { db: unknown } = { db: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db, isInitialized: true }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let ai: ScriptedAi;
let groceriesId: string;

beforeEach(async () => {
    silenceAppLogs();
    window.scrollTo = jest.fn(); // the card's animation calls it; jsdom has none
    localStorage.clear();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    const [pot] = await rows('SELECT id FROM accounts');
    const [kitty] = await rows('SELECT id FROM members WHERE is_kitty = 1');
    groceriesId = String((await rows(`SELECT id FROM categories WHERE name = 'Groceries'`))[0].id);
    await db.run(`UPDATE accounts SET currency = 'GBP', name = 'Home pot'`);
    localStorage.setItem('activeAccountId', String(pot.id));
    await db.run(
        `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at)
            VALUES ('coffee', ?, ?, ?, 'EXPENSE', 450, 'Coffee', 'Coffee', '2026-12-01', 'completed', ?, ?)`,
        [pot.id, kitty.id, groceriesId, STAMP, STAMP]
    );
    ai = new ScriptedAi();
});

afterEach(() => {
    jest.restoreAllMocks();
});

const rows = async (sql: string) => (await db.query(sql)).values;
const coffee = async () => (await rows(`SELECT amount FROM transactions WHERE id = 'coffee'`))[0].amount;
const decisions = () => rows('SELECT status, rejection_reason, reviewed_at IS NOT NULL AS reviewed FROM changesets ORDER BY id');

const App = ({ tab }: { tab: 'Agent' | 'Home' }) => (
    <AccountProvider>
        <ChangeSetProvider>
            <PotSwitcher />
            {tab === 'Agent' ? <AgentTab /> : null}
        </ChangeSetProvider>
    </AccountProvider>
);

async function openAgentTab() {
    const { rerender } = render(<App tab="Agent" />);
    await screen.findByPlaceholderText(/Paste notes/);
    return {
        leave: () => rerender(<App tab="Home" />),
        comeBack: () => rerender(<App tab="Agent" />),
    };
}

const changeCoffee = (amount: number): Call => ['updateTransactionChangeRequest', { transactionId: 'coffee', amount }];
const confirm: Call = ['confirmChangeSet', { title: 'Coffee' }];

async function write(note: string) {
    fireEvent.change(await screen.findByPlaceholderText(/Paste notes/), { target: { value: note } });
    fireEvent.click(screen.getByRole('button', { name: /Parse/ }));
}

const card = () => screen.findByRole('button', { name: /Approve/ });
const cardSays = async () => { await card(); return (await screen.findAllByRole('listitem')).map((item) => item.querySelector('.sr-only')!.textContent); };
const noCard = () => waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());

/** The AI suggests £5.50 for the coffee, and the user leaves the card and comes back to it. */
async function comeBackToTheCard() {
    const tab = await openAgentTab();
    ai.willAnswer(calls(changeCoffee(5.5), confirm));
    await write('The coffee was 5.50');
    expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
    tab.leave();
    await noCard();
    tab.comeBack();
    await card();
    expect(ai.requests).toHaveLength(1);
    return tab;
}

function requestChanges(message: string) {
    fireEvent.click(screen.getByRole('button', { name: /Request Changes/ }));
    fireEvent.change(screen.getByPlaceholderText('Tell the AI what to change...'), { target: { value: message } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('a card the user left and came back to', () => {
    it('Request Changes: the AI gets the message, and the next card shows the new suggestion', async () => {
        await comeBackToTheCard();
        ai.willAnswer(calls(changeCoffee(5.8), confirm));

        requestChanges('It was 5.80');

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldNotes()).toEqual(['The coffee was 5.50']);
        expect(ai.toldDecisions()).toEqual([{ success: false, feedback: expect.stringContaining('It was 5.80') }]);
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(screen.queryByText(/Proposing/)).toBeNull();

        fireEvent.click(await card());
        await waitFor(async () => expect(await coffee()).toBe(580));
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
        expect(await decisions()).toEqual([
            { status: 'rejected', rejection_reason: 'It was 5.80', reviewed: 1 },
            { status: 'approved', rejection_reason: null, reviewed: 1 },
        ]);
    });

    it('Approve: the AI is told it was approved', async () => {
        await comeBackToTheCard();

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldDecisions()).toEqual([{ success: true, message: expect.stringContaining('approved and applied successfully') }]);
        expect(await coffee()).toBe(550);
    });

    it('Reject: the AI is told it was rejected', async () => {
        await comeBackToTheCard();

        fireEvent.click(screen.getByRole('button', { name: 'Reject this suggestion' }));

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldDecisions()).toEqual([{ success: false, rejected: true, message: expect.stringContaining('rejected completely') }]);
        expect(await coffee()).toBe(450);
    });

    it('an approval that fails: the AI is told, and its corrected suggestion can be approved', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await comeBackToTheCard();
        await db.run(`UPDATE transactions SET amount = 600 WHERE id = 'coffee'`); // as the user taps
        ai.willAnswer(calls(changeCoffee(5.5), confirm));

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldDecisions()).toEqual([{ success: false, error: expect.stringContaining('modified by another operation') }]);
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £6.00 to £5.50')]);
        fireEvent.click(await card());
        await waitFor(async () => expect(await coffee()).toBe(550));
    });

    it('more than once, and with a request for changes in between: the AI still hears every decision', async () => {
        const tab = await comeBackToTheCard();
        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        requestChanges('It was 5.80');
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await card();
        tab.leave();
        await noCard();
        tab.comeBack();

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(3));
        expect(ai.toldDecisions()).toEqual([
            { success: false, feedback: expect.stringContaining('It was 5.80') },
            { success: true, message: expect.stringContaining('approved') },
        ]);
    });
});

describe('a user who leaves while the AI is still working', () => {
    it('finds the card when they come back, and the AI hears their decision', async () => {
        const tab = await openAgentTab();
        const answer = ai.hold();
        ai.willAnswer(calls(changeCoffee(5.5), confirm));
        await write('The coffee was 5.50');
        tab.leave();
        await answer();
        tab.comeBack();

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldDecisions()).toEqual([{ success: true, message: expect.stringContaining('approved') }]);
    });

    it('and comes back before it is done: the tab says the AI is working, and then shows the card', async () => {
        const tab = await openAgentTab();
        const answer = ai.hold();
        ai.willAnswer(calls(changeCoffee(5.5), confirm));
        await write('The coffee was 5.50');
        tab.leave();
        tab.comeBack();

        await screen.findByText('Proposing');
        await answer();

        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
    });
});

it('once everything is decided, the next visit starts a new conversation', async () => {
    const tab = await comeBackToTheCard();
    fireEvent.click(await card());
    await waitFor(() => expect(ai.requests).toHaveLength(2));
    await screen.findByText(/Parsed entries will appear here/, {}, { timeout: 3000 }); // the proposal is cleared

    tab.leave();
    tab.comeBack();
    await write('Milk 2');

    await waitFor(() => expect(ai.requests).toHaveLength(3));
    expect(ai.toldNotes()).toEqual(['Milk 2']);
});

describe('a user who opens another pot', () => {
    beforeEach(async () => {
        await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
    });

    async function openTrip() {
        fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Trip/ }));
        await screen.findByRole('button', { name: /Current Pot Trip/ });
    }
    const potOf = async (description: string) =>
        (await rows(`SELECT a.name FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.description = '${description}'`)).map((pot) => pot.name);
    const add = (amount: number, description: string): Call =>
        ['createTransactionChangeRequest', { type: 'EXPENSE', amount, description, categoryId: groceriesId }];

    it('while a card waits: what they ask the AI for is still about the pot the card belongs to', async () => {
        await comeBackToTheCard();
        await openTrip();
        ai.willAnswer(calls(add(2.5, 'Milk'), confirm));

        requestChanges('And milk for 2.50');

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.requests[1].potContext?.currency).toBe('GBP');
        fireEvent.click(await card());
        await waitFor(async () => expect(await potOf('Milk')).toEqual(['Home pot']));
        expect(await coffee()).toBe(550);
    });

    it('and then writes a note: a new conversation about the open pot, without the old suggestion', async () => {
        await comeBackToTheCard();
        ai.willAnswer(says('Which coffee?')); // and no new card
        requestChanges('The other coffee');
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await openTrip();
        ai.willAnswer(calls(add(300, 'Tea'), confirm));

        await write('Tea 300');

        expect(await cardSays()).toEqual([expect.stringContaining('Tea, ¥300')]);
        expect(ai.toldNotes()).toEqual(['Tea 300']);
        expect(ai.requests.at(-1)!.potContext?.currency).toBe('JPY');
    });
});

describe('the AI stops without a new card', () => {
    const working = () => screen.queryByText(/^(Proposing|Fixing)$/);

    it('after the user asked for changes: the tab does not say it is still working', async () => {
        await comeBackToTheCard();
        ai.willAnswer(says('Which coffee do you mean?'));

        requestChanges('The other coffee');

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await screen.findByText(/The AI stopped without a suggestion/);
        expect(working()).toBeNull();
    });

    it('after an approval that failed: the same, and nothing is saved', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await comeBackToTheCard();
        await db.run(`UPDATE transactions SET amount = 600 WHERE id = 'coffee'`);
        ai.willAnswer(says('The entry was changed.'));

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await screen.findByText(/The AI stopped without a suggestion/, {}, { timeout: 3000 });
        expect(working()).toBeNull();
        expect(await coffee()).toBe(600);
    });

    it('because the message did not get through: the tab says so, and the AI gets it with the next note, also after leaving the tab', async () => {
        const tab = await comeBackToTheCard();
        ai.willAnswer(new Error('No connection'));

        requestChanges('It was 5.80');

        await screen.findByText(/Error: No connection/);
        expect(working()).toBeNull();
        tab.leave();
        tab.comeBack();
        await screen.findByText(/Error: No connection/);
        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        await write('Try again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(ai.toldDecisions()).toEqual([{ success: false, feedback: expect.stringContaining('It was 5.80') }]);
    });
});

it('while an approval is being saved, the card says so and its buttons do nothing, also after coming back', async () => {
    const tab = await comeBackToTheCard();
    const isDisabled = (name: string | RegExp) => screen.getByRole('button', { name }).hasAttribute('disabled');
    const save = db.executeSet;
    let finish = () => {};
    jest.spyOn(db, 'executeSet').mockImplementation(async (...args) => {
        await new Promise<void>((resolve) => { finish = resolve; });
        return save.apply(db, args);
    });

    fireEvent.click(await card());

    for (const visit of ['stays', 'comes back']) {
        if (visit === 'comes back') {
            tab.leave();
            await noCard();
            tab.comeBack();
        }
        await screen.findByRole('button', { name: 'Saving...' });
        expect([/Saving/, /Request Changes/, 'Reject this suggestion'].map(isDisabled)).toEqual([true, true, true]);
        expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
        expect(screen.queryByPlaceholderText(/Paste notes/)).toBeNull();
    }
    await act(async () => finish());

    await screen.findByText('Changes applied successfully');
    expect(await coffee()).toBe(550);
    await waitFor(() => expect(ai.toldDecisions()).toEqual([{ success: true, message: expect.any(String) }]));
});
