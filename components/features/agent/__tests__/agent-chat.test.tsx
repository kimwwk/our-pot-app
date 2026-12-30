/**
 * The conversation with the AI, when it does not go straight from a note to a
 * decision. The user can leave the Agent tab while the AI works or a card waits,
 * and come back; they can stop the AI; and a request can fail. The AI still hears
 * what they decide, nothing they typed is lost, and the tab says what is true.
 *
 * The AI SDK is the real one and only the answers of the AI API are scripted, so
 * `ai.requests` is what the AI really gets. The Agent tab, the account and
 * proposal contexts and the SQLite database are the real ones too.
 */
import './helpers/web-streams';
import { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentTab } from '../AgentTab';
import { PotSwitcher } from '@/components/common/PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { ChangeSetProvider, useChangeSet, type ChangeSetContextData } from '@/lib/data/contexts/ChangeSetContext';
import { createPot } from '@/lib/data/actions/createPot';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { findWrongBalances } from '@/lib/data/__tests__/helpers/snapshot';
import { ScriptedAi, calls, halfAnswer, says, type Call } from './helpers/scripted-ai';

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

/** The conversation the app keeps, for what no tap on the screen can reach. */
const conversation: { kept: ChangeSetContextData['keptChat'] } = { kept: () => null };
const KeepConversation = () => {
    const { keptChat } = useChangeSet();
    useEffect(() => { conversation.kept = keptChat; }, [keptChat]);
    return null;
};

const App = ({ tab }: { tab: 'Agent' | 'Home' }) => (
    <AccountProvider>
        <ChangeSetProvider>
            <KeepConversation />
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

const field = () => screen.getByPlaceholderText<HTMLTextAreaElement>(/Paste notes/);
const tap = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const offline = () => new TypeError('Failed to fetch');
const tabSays = (text: string | RegExp) => screen.findByText(text, {}, { timeout: 3000 });
/** The tab also has other texts, so this is what must not be among them. */
const tabDoesNotSay = (...texts: RegExp[]) => texts.forEach((text) => expect(screen.queryByText(text)).toBeNull());
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const NOTE_IS_BACK = 'Your note is back in the text field. Tap Parse to send it again.';
const IS_SAVED = 'The changes you approved are saved.';

async function openPot(name: string) {
    fireEvent.click(screen.getByRole('button', { name: /Current Pot/ }));
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
    await screen.findByRole('button', { name: new RegExp(`Current Pot ${name}`) });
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
    await wait(1200); // the proposal is cleared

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

    const openTrip = () => openPot('Trip');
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

    it('with a currency without cents: an amount with decimals goes back to the AI to correct', async () => {
        await openAgentTab();
        await openTrip();
        ai.willAnswer(calls(add(300.5, 'Tea')), calls(add(300, 'Tea'), confirm));

        await write('Tea 300');

        expect(await cardSays()).toEqual([expect.stringContaining('Tea, ¥300')]);
        expect(ai.toldItsOwnParts()).toEqual([['tool-createTransactionChangeRequest', 'output-error']]);
    });
});

describe('the user stops a request that hangs', () => {
    it('with their first note: it is back in the text field, and the AI gets only what they make of it', async () => {
        const tab = await openAgentTab();
        ai.willBreakOff('hangs');
        await write('The coffee was 5.50');
        await tabSays('Proposing');
        tab.leave();
        tab.comeBack();
        expect(field().disabled).toBe(true);

        await tap('Stop');

        await tabSays('You stopped the AI.');
        await tabSays(NOTE_IS_BACK);
        tabDoesNotSay(/Proposing/, /Parsed entries/);
        noButton('Send again');
        for (const visit of ['stays', 'comes back']) {
            if (visit === 'comes back') {
                tab.leave();
                tab.comeBack();
            }
            expect([field().value, field().disabled]).toEqual(['The coffee was 5.50', false]);
        }
        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        await write('The coffee was 5.80');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(ai.toldNotes()).toEqual(['The coffee was 5.80']);
    });

    it.each(['a note', 'Send again'])('and then sends %s, which the AI answers without a card: the tab no longer says it was stopped', async (what) => {
        await openAgentTab();
        if (what === 'Send again') ai.willAnswer(calls(['getCategories', {}]));
        ai.willBreakOff('hangs');
        await write('Which day was the coffee?');
        await tap('Stop');
        await tabSays('You stopped the AI.');

        ai.willAnswer(says('It was the first of December.'));
        if (what === 'Send again') await tap('Send again');
        else await write('Which day was the coffee?');

        await tabSays(/Parsed entries/);
        tabDoesNotSay(/You stopped/, /is kept/, /is back/);
        noButton('Send again');
        expect(field().value).toBe('');
    });

    it('after the AI began to work on their note: the note is kept, and Send again goes on from there', async () => {
        const tab = await openAgentTab();
        ai.willAnswer(calls(['getCategories', {}]));
        ai.willBreakOff('hangs');
        await write('The coffee was 5.50');
        await waitFor(() => expect(ai.requests).toHaveLength(2));

        await tap('Stop');

        await tabSays('Your note is kept:');
        tab.leave();
        tab.comeBack();
        await tabSays('“The coffee was 5.50”');
        expect([field().value, field().disabled]).toEqual(['', false]);
        ai.willAnswer(calls(changeCoffee(5.5), confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
        expect(ai.requests).toHaveLength(3);
        expect(ai.toldNotes()).toEqual(['The coffee was 5.50']);
        tabDoesNotSay(/You stopped/);
    });

    it('with what they asked to change: their words are kept, and Send again brings the new card', async () => {
        await comeBackToTheCard();
        ai.willBreakOff('hangs');
        requestChanges('It was 5.80');

        await tap('Stop');

        await tabSays('Your message and the suggestion are kept:');
        await tabSays('“It was 5.80”');
        tabDoesNotSay(/Proposing/, /No new suggestion/);
        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(ai.toldDecisions()).toEqual([{ success: false, feedback: expect.stringContaining('It was 5.80') }]);
    });

    it('right after the AI asked for approval: the card shows, and the AI hears their decision', async () => {
        await openAgentTab();
        ai.willBreakOff('hangs', halfAnswer(changeCoffee(5.5), confirm));
        await write('The coffee was 5.50');
        await waitFor(async () => expect(await decisions()).toHaveLength(1));
        await tabSays('Proposing');
        tabDoesNotSay(/Awaiting your approval/); // there is no card yet

        await tap('Stop');

        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
        tabDoesNotSay(/You stopped/);
        fireEvent.click(await card());
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldDecisions()).toEqual([{ success: true, message: expect.stringContaining('approved') }]);
    });

    it('after an approval, when the AI had begun something new: the tab says what is saved, and Send again goes on with the rest', async () => {
        await comeBackToTheCard();
        ai.willAnswer(calls(['resetChangeSet', {}], changeCoffee(6)));
        ai.willBreakOff('hangs');
        fireEvent.click(await card());

        await tap('Stop');

        await tabSays(`${IS_SAVED} The AI had not finished its next suggestion.`);
        ai.willAnswer(calls(confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £5.50 to £6.00')]);
    });

    it.each(['is still coming', 'is already here'])('while the app carries out a tool call of an answer that %s: the AI is not asked again until they say so', async (answer) => {
        await openAgentTab();
        let finish = () => {};
        const read = db.query;
        const slow = jest.spyOn(db, 'query').mockImplementation(async (...args) => {
            if (args[0].includes('FROM transactions')) await new Promise<void>((resolve) => { finish = resolve; });
            return read.apply(db, args);
        });
        if (answer === 'is already here') ai.willAnswer(calls(changeCoffee(5.5)));
        else ai.willBreakOff('hangs', calls(changeCoffee(5.5)).slice(0, -2));
        await write('The coffee was 5.50');
        await waitFor(() => expect(slow.mock.calls.some(([sql]) => sql.includes('FROM transactions'))).toBe(true));
        await tap('Stop');
        slow.mockRestore();

        finish();

        await tabSays('You stopped the AI.');
        await wait(100);
        expect(ai.requests).toHaveLength(1);
        ai.willAnswer(calls(confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
        expect(ai.toldItsOwnParts()).toEqual([['tool-updateTransactionChangeRequest', 'output-available']]);
    });
});

describe('a request that does not get through', () => {
    it('with the first note: it is back in the text field, also after leaving the tab', async () => {
        const tab = await openAgentTab();
        ai.willAnswer(offline(), offline());
        await write('The coffee was 5.50');

        await tabSays('The AI could not be reached.');
        await tabSays(NOTE_IS_BACK);
        tab.leave();
        tab.comeBack();
        expect(field().value).toBe('The coffee was 5.50');
        const parse = screen.getByRole('button', { name: /Parse/ });
        act(() => { parse.click(); parse.click(); }); // the second tap does nothing
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await waitFor(() => expect(field().value).toBe('The coffee was 5.50')); // still no connection
        expect(ai.requests).toHaveLength(2);

        fireEvent.click(screen.getByRole('button', { name: /Parse/ }));
        await waitFor(() => expect(ai.requests).toHaveLength(3));
        expect(ai.toldNotes()).toEqual(['The coffee was 5.50']);
    });

    it('with what the user asked to change: the tab says it is kept, also after leaving, and Send again brings the new card', async () => {
        const tab = await comeBackToTheCard();
        ai.willAnswer(offline(), offline());

        requestChanges('It was 5.80');

        await tabSays('The AI could not be reached.');
        tab.leave();
        tab.comeBack();
        await tabSays('Your message and the suggestion are kept:');
        await tabSays('“It was 5.80”');
        tabDoesNotSay(/No new suggestion/, /Parsed entries/);
        const sendAgain = await screen.findByRole('button', { name: 'Send again' });
        act(() => { sendAgain.click(); sendAgain.click(); }); // the second tap does nothing
        await waitFor(() => expect(ai.requests).toHaveLength(3));
        await tabSays('“It was 5.80”'); // still no connection
        expect(ai.requests).toHaveLength(3);

        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(ai.toldDecisions()).toEqual([{ success: false, feedback: expect.stringContaining('It was 5.80') }]);
        tabDoesNotSay(/could not be reached/);
    });

    it('with what the user asked to change, and they write another note instead: the AI gets both', async () => {
        await comeBackToTheCard();
        ai.willAnswer(offline());
        requestChanges('It was 5.80');
        await tabSays('The AI could not be reached.');

        ai.willAnswer(calls(changeCoffee(5.8), confirm));
        await write('Try again');

        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.80')]);
        expect(ai.toldDecisions()).toEqual([{ success: false, feedback: expect.stringContaining('It was 5.80') }]);
        expect(ai.toldNotes()).toEqual(['The coffee was 5.50', 'Try again']);
    });

    it.each([
        ['Approve', /Approve/, IS_SAVED, 550],
        ['Reject', 'Reject this suggestion', 'Nothing was saved from the suggestion you rejected.', 450],
        ['Close', 'Close', 'There was nothing left to approve, so nothing was changed.', 450],
    ])('after %s: the tab says only what became of the changes', async (decision, button, result, amount) => {
        const tab = await comeBackToTheCard();
        if (decision === 'Close') {
            tab.leave();
            await db.run(`UPDATE transactions SET deleted_at = '${STAMP}' WHERE id = 'coffee'`);
            tab.comeBack();
        }
        ai.willAnswer(offline());

        fireEvent.click(await screen.findByRole('button', { name: button }));

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await wait(1200); // the proposal is cleared
        expect(screen.getAllByRole('status').map((box) => box.textContent)).toEqual([result]);
        tabDoesNotSay(/Parsed entries/);
        noButton('Send again');
        expect([field().value, field().disabled]).toEqual(['', false]);
        expect(await coffee()).toBe(amount);
    });

    it('because the AI service fails: the tab does not show what it answered', async () => {
        await openAgentTab();
        ai.willAnswer(new Error('{"error":"Failed to process chat request"}'));

        await write('The coffee was 5.50');

        await waitFor(() => expect(screen.getAllByRole('status').map((box) => box.textContent)).toEqual([`The AI could not be reached.${NOTE_IS_BACK}`]));
        expect(document.body.textContent).not.toContain('Failed');
    });

    it('with an approval that failed: the tab says nothing was saved, and Send again lets the AI correct it', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await comeBackToTheCard();
        await db.run(`UPDATE transactions SET amount = 600 WHERE id = 'coffee'`);
        ai.willAnswer(offline());

        fireEvent.click(await card());

        await tabSays('The changes could not be saved.');
        ai.willAnswer(calls(changeCoffee(5.5), confirm));
        await tap('Send again');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £6.00 to £5.50')]);
    });
});

describe.each([['the user stops', 'hangs' as const], ['the connection is lost', offline()]])('%s in the middle of an answer', (_, end) => {
    const breaksOff = async () => { if (end === 'hangs') await tap('Stop'); };

    it('before a whole tool call: the AI has not begun, so the note is back in the text field', async () => {
        await openAgentTab();
        ai.willBreakOff(end, halfAnswer());
        await write('The coffee was 5.50');
        await breaksOff();

        await tabSays(NOTE_IS_BACK);
        await write('The coffee was 5.80');
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        expect(ai.toldNotes()).toEqual(['The coffee was 5.80']);
        expect(ai.toldItsOwnParts()).toEqual([]);
    });

    it('after one: the AI gets that tool call back with its result, and nothing it had half said', async () => {
        await openAgentTab();
        ai.willBreakOff(end, halfAnswer(changeCoffee(5.5)));
        await write('The coffee was 5.50');
        await breaksOff();
        await tabSays('Your note is kept:');

        ai.willAnswer(calls(confirm));
        await tap('Send again');

        expect(await cardSays()).toEqual([expect.stringContaining('amount from £4.50 to £5.50')]);
        expect(ai.toldItsOwnParts()).toEqual([['tool-updateTransactionChangeRequest', 'output-available']]);
    });
});

describe('while the AI still answers a decision', () => {
    it('the tab says that the changes are saved, with nothing to wait for or to stop', async () => {
        await comeBackToTheCard();
        const answer = ai.hold();
        const isSettled = () => {
            expect(screen.getAllByRole('status').map((box) => box.textContent)).toEqual([IS_SAVED]);
            tabDoesNotSay(/Proposing/, /Parsed entries/);
            noButton('Stop');
            expect(field().disabled).toBe(false);
        };

        fireEvent.click(await card());

        await tabSays(IS_SAVED);
        isSettled();
        await wait(1200); // the proposal is cleared
        isSettled();
        await answer();
        isSettled();
    });

    it('until it has something new: then the tab says it is working, and shows the new card', async () => {
        await comeBackToTheCard();
        ai.willAnswer(calls(['resetChangeSet', {}], changeCoffee(6)));
        ai.willBreakOff('hangs');

        fireEvent.click(await card());

        await tabSays('Proposing');
        await screen.findByRole('button', { name: 'Stop' });
        expect(field().disabled).toBe(true);
        tabDoesNotSay(/are saved/);
    });

    it.each([/Approve/, 'Reject this suggestion'])('the next note does not wait for it, even if it hangs, and can be stopped itself (%s)', async (decision) => {
        await comeBackToTheCard();
        ai.willBreakOff('hangs', halfAnswer());
        fireEvent.click(await screen.findByRole('button', { name: decision }));
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await wait(1200); // the proposal is cleared

        ai.willBreakOff('hangs');
        await write('Now it was 6.00');
        await tap('Stop');
        await tabSays(NOTE_IS_BACK);
        ai.willAnswer(calls(changeCoffee(6), confirm));
        await write('Now it was 6.00');

        expect(await cardSays()).toEqual([expect.stringContaining('to £6.00')]);
        expect(ai.requests).toHaveLength(4);
        expect(ai.toldNotes()).toEqual(['The coffee was 5.50', 'Now it was 6.00']);
        expect(ai.toldDecisions()).toEqual([{ success: decision !== 'Reject this suggestion', message: expect.any(String), ...(decision === 'Reject this suggestion' && { rejected: true }) }]);
        expect(ai.toldItsOwnParts().at(-1)).toEqual(['tool-confirmChangeSet', 'output-available']);
    });

    it('a note sent just as the AI asks for approval again is not sent: the card goes first', async () => {
        await comeBackToTheCard();
        ai.willBreakOff('hangs', calls(['resetChangeSet', {}], changeCoffee(6), confirm).slice(0, -2));
        const onSent = jest.fn();
        const save = db.executeSet;
        // Parse is off by then, unless the tap comes before the screen has changed. So this asks the conversation itself.
        jest.spyOn(db, 'executeSet').mockImplementation(async (...args) => {
            if (args[0][0].statement.includes('INTO changesets')) conversation.kept()!.sendNote('Taxi 25', onSent);
            return save.apply(db, args);
        });

        fireEvent.click(await card());

        await waitFor(async () => expect(await cardSays()).toEqual([expect.stringContaining('amount from £5.50 to £6.00')]));
        await wait(100);
        expect(onSent).not.toHaveBeenCalled();
        expect(ai.requests).toHaveLength(2);
    });
});

describe('the AI stops without a new card', () => {
    const working = () => screen.queryByText(/^(Proposing|Fixing)$/);

    it('after the user asked for changes: the tab does not say it is still working', async () => {
        await comeBackToTheCard();
        ai.willAnswer(says('Which coffee do you mean?'));

        requestChanges('The other coffee');

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await tabSays('No new suggestion');
        await tabSays('Nothing is waiting for your approval.');
        expect(working()).toBeNull();
    });

    it('after an approval, while it goes on with the rest of the note: the tab says the changes are saved', async () => {
        await comeBackToTheCard();
        ai.willAnswer(calls(['resetChangeSet', {}], changeCoffee(6)), says('How much was the taxi?'));

        fireEvent.click(await card());

        await tabSays(`${IS_SAVED} Nothing is waiting for your approval.`);
        expect(await coffee()).toBe(550);
    });

    it('after an approval that failed: the tab says that nothing was saved', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        await comeBackToTheCard();
        await db.run(`UPDATE transactions SET amount = 600 WHERE id = 'coffee'`);
        ai.willAnswer(says('The entry was changed.'));

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await tabSays('The changes could not be saved. Nothing is waiting for your approval.');
        expect(working()).toBeNull();
        expect(await coffee()).toBe(600);
    });
});

describe('an approval that fails', () => {
    const NOT_SAVED = 'The changes could not be saved.';
    const GAVE_UP = "Couldn't draft that, try rephrasing";
    const boxes = () => screen.queryAllByRole('status').map((box) => box.textContent);
    /** A tool call the app refuses: the pound has no tenth of a penny. */
    const badCall = () => calls(changeCoffee(5.555));

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    /** The entry changed as the user taps Approve, so the approval is refused. */
    async function approveInVain() {
        await db.run(`UPDATE transactions SET amount = 600 WHERE id = 'coffee'`);
        fireEvent.click(await card());
    }

    it('and the AI drops its draft: the tab says that nothing was saved, until the next note', async () => {
        await comeBackToTheCard();
        ai.willAnswer(calls(['resetChangeSet', {}]), says('The entry was changed.'));

        await approveInVain();

        await waitFor(() => expect(ai.requests).toHaveLength(3));
        await waitFor(() => expect(boxes()).toEqual([NOT_SAVED]));
        tabDoesNotSay(/Parsed entries/, /Proposing/);
        await wait(600); // the time after which a failed proposal is the AI's to correct
        expect(boxes()).toEqual([NOT_SAVED]);
        expect([field().value, field().disabled]).toEqual(['', false]);
        ai.willAnswer(calls(changeCoffee(5.5), confirm));
        await write('The coffee was 5.50');
        expect(await cardSays()).toEqual([expect.stringContaining('amount from £6.00 to £5.50')]);
        tabDoesNotSay(/could not be saved/);
    });

    it('and the AI drops its draft while the user is in another tab: the tab says so when they come back', async () => {
        const tab = await comeBackToTheCard();
        const answer = ai.hold();
        ai.willAnswer(calls(['resetChangeSet', {}]), says('The entry was changed.'));
        await approveInVain();
        await waitFor(() => expect(ai.requests).toHaveLength(2));
        tab.leave();
        await answer();
        await waitFor(() => expect(ai.requests).toHaveLength(3));
        await wait(600);

        tab.comeBack();

        await tabSays(NOT_SAVED);
    });

    it('and the AI then fails three more times: the tab says both, not only that it could not draft that', async () => {
        await comeBackToTheCard();
        ai.willAnswer(badCall(), badCall(), badCall());

        await approveInVain();

        await waitFor(() => expect(ai.requests).toHaveLength(4));
        await waitFor(() => expect(boxes()).toEqual([NOT_SAVED, GAVE_UP]));
        expect(await coffee()).toBe(600);
    });

    it('because the phone cannot write to its database, and the AI asks for approval again in vain: the tab says that nothing was saved', async () => {
        await comeBackToTheCard();
        const full = () => Promise.reject(new Error('database or disk is full'));
        jest.spyOn(db, 'run').mockImplementation(full);
        jest.spyOn(db, 'executeSet').mockImplementation(full);
        ai.willAnswer(calls(confirm), calls(confirm), calls(confirm));

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(4));
        await waitFor(() => expect(boxes()).toEqual([NOT_SAVED, GAVE_UP]));
        await wait(600);
        expect(boxes()).toEqual([NOT_SAVED, GAVE_UP]);
        expect(await coffee()).toBe(450);
    });

    it('because the phone cannot write the changes: the tab says that nothing was saved', async () => {
        await comeBackToTheCard();
        jest.spyOn(db, 'executeSet').mockImplementation(() => Promise.reject(new Error('database or disk is full')));
        ai.willAnswer(says('The phone has no space left.'));

        fireEvent.click(await card());

        await waitFor(() => expect(ai.requests).toHaveLength(2));
        await wait(600);
        await tabSays(`${NOT_SAVED} Critical error occurred`);
        expect(await coffee()).toBe(450);
        expect(await decisions()).toEqual([expect.objectContaining({ status: 'execution_failed' })]);
    });

    it('and the AI corrects it: the tab says so while the AI works and with the new card, but not while that is saved', async () => {
        await comeBackToTheCard();
        const answer = ai.hold();
        ai.willAnswer(calls(changeCoffee(5.5), confirm));

        await approveInVain();

        await wait(600);
        await tabSays(`${NOT_SAVED} AI is recovering from error`);
        await answer();
        await card();
        await tabSays(`${NOT_SAVED} Awaiting your approval`);
        const save = db.executeSet;
        let finish = () => {};
        jest.spyOn(db, 'executeSet').mockImplementation(async (...args) => {
            await new Promise<void>((resolve) => { finish = resolve; });
            return save.apply(db, args);
        });
        fireEvent.click(await card());
        await screen.findByRole('button', { name: 'Saving...' });
        tabDoesNotSay(/could not be saved/);
        await act(async () => finish());
        await tabSays(IS_SAVED);
        tabDoesNotSay(/could not be saved/);
        expect(await coffee()).toBe(550);
    });

    describe('because the phone cannot write, and then the user starts something new: the old error is gone', () => {
        const oldErrorIsGone = () => tabDoesNotSay(/Critical error/, /could not be saved/);

        beforeEach(async () => {
            await comeBackToTheCard();
            jest.spyOn(db, 'executeSet').mockImplementationOnce(() => Promise.reject(new Error('database or disk is full')));
        });

        it('with a new note, while the AI works on it and when it answers without a card', async () => {
            ai.willAnswer(says('The phone has no space left.'));
            fireEvent.click(await card());
            await wait(600); // the time after which a failed proposal is the AI's to correct
            await tabSays(`${NOT_SAVED} Critical error occurred`);
            const answer = ai.hold();
            ai.willAnswer(says('How much was the tea?'));

            await write('Tea');

            await tabSays('AI is building a changeset');
            oldErrorIsGone();
            await answer();
            await tabSays('Nothing is waiting for your approval.');
            oldErrorIsGone();
        });

        it('with Request Changes on the corrected card', async () => {
            ai.willAnswer(calls(changeCoffee(6), confirm));
            fireEvent.click(await card());
            await tabSays(`${NOT_SAVED} Awaiting your approval`);
            const answer = ai.hold();
            ai.willAnswer(says('Which coffee do you mean?'));

            requestChanges('The other coffee');

            await tabSays('AI is building a changeset');
            oldErrorIsGone();
            await answer();
            await tabSays('Nothing is waiting for your approval.');
            oldErrorIsGone();
        });
    });

    describe('is said only in the pot where it failed', () => {
        const notSaidHere = () => tabDoesNotSay(/could not be saved/, /Critical error/, /recovering from error/);

        beforeEach(async () => {
            await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
        });

        it('when the AI dropped its draft, also after leaving the tab in the other pot', async () => {
            const tab = await comeBackToTheCard();
            ai.willAnswer(calls(['resetChangeSet', {}]), says('The entry was changed.'));
            await approveInVain();
            await waitFor(() => expect(boxes()).toEqual([NOT_SAVED]));

            await openPot('Trip');

            await tabSays('Parsed entries will appear here for review');
            expect(boxes()).toEqual([]);
            tab.leave();
            tab.comeBack();
            await tabSays('Parsed entries will appear here for review');
            expect(boxes()).toEqual([]);
            await openPot('Home pot');
            await tabSays(NOT_SAVED);
        });

        it('when the phone cannot write and the AI only says something', async () => {
            await comeBackToTheCard();
            jest.spyOn(db, 'executeSet').mockImplementationOnce(() => Promise.reject(new Error('database or disk is full')));
            ai.willAnswer(says('The phone has no space left.'));
            fireEvent.click(await card());
            await tabSays(`${NOT_SAVED} Critical error occurred`);

            await openPot('Trip');

            await tabSays('Nothing is waiting for your approval.');
            notSaidHere();
            await openPot('Home pot');
            await tabSays(`${NOT_SAVED} Critical error occurred`);
        });

        it('when the AI corrects it', async () => {
            await comeBackToTheCard();
            const answer = ai.hold();
            ai.willAnswer(calls(changeCoffee(5.5), confirm));
            await approveInVain();
            await tabSays(`${NOT_SAVED} AI is recovering from error`);

            await openPot('Trip');

            await tabSays('AI is building a changeset');
            notSaidHere();
            await answer();
            await card();
            await tabSays('Awaiting your approval');
            notSaidHere();
            await openPot('Home pot');
            await tabSays(`${NOT_SAVED} Awaiting your approval`);
        });

        it('when the AI could not be reached after it', async () => {
            await comeBackToTheCard();
            ai.willAnswer(offline());
            await approveInVain();
            await tabSays('The AI could not be reached.');
            await tabSays(NOT_SAVED);

            await openPot('Trip');

            await tabSays('The AI could not be reached.');
            notSaidHere();
            await openPot('Home pot');
            await tabSays(NOT_SAVED);
        });

        describe('which is where the user finds out, if they go to the other pot while it is being saved', () => {
            /** The user taps Approve, and the AI drops its draft once it hears of the failure. Returns what makes the save fail. */
            async function approveSlowlyInVain() {
                ai.willAnswer(calls(['resetChangeSet', {}]), says('The phone has no space left.'));
                let fail = () => {};
                jest.spyOn(db, 'executeSet').mockImplementationOnce(() => new Promise((_, reject) => {
                    fail = () => reject(new Error('database or disk is full'));
                }));
                fireEvent.click(await card());
                await screen.findByRole('button', { name: 'Saving...' });
                return async () => {
                    await act(async () => fail());
                    await waitFor(() => expect(ai.requests).toHaveLength(3));
                };
            }
            async function isSaidInTripOnly() {
                await waitFor(() => expect(boxes()).toEqual([NOT_SAVED]));
                await openPot('Home pot');
                await tabSays('Parsed entries will appear here for review');
                expect(boxes()).toEqual([]);
                await openPot('Trip');
                await tabSays(NOT_SAVED);
            }

            it('with the AI tab open', async () => {
                await comeBackToTheCard();
                const fail = await approveSlowlyInVain();
                await openPot('Trip');

                await fail();

                await isSaidInTripOnly();
            });

            it('with the other pot still opening: the phone reads it only once the save has ended', async () => {
                await comeBackToTheCard();
                const fail = await approveSlowlyInVain();
                const read = AccountRepository.prototype.getById;
                let opens = () => {};
                const reads = jest.spyOn(AccountRepository.prototype, 'getById').mockImplementationOnce(async function (this: AccountRepository, id) {
                    await new Promise<void>((resolve) => { opens = resolve; });
                    return read.call(this, id);
                });
                const opened = openPot('Trip');
                await waitFor(() => expect(reads).toHaveBeenCalled());
                await fail();

                await act(async () => opens());
                await opened;

                await isSaidInTripOnly();
            });

            it('with another tab open, once they are back in the AI tab', async () => {
                const tab = await comeBackToTheCard();
                const fail = await approveSlowlyInVain();
                tab.leave();
                await openPot('Trip');
                await fail();

                tab.comeBack();

                await isSaidInTripOnly();
            });

            it('with Chat open, once they are back in Direct Entry', async () => {
                await comeBackToTheCard();
                const fail = await approveSlowlyInVain();
                await tap('forum Chat');
                await fail();
                await openPot('Trip');

                await tap('edit_note Direct Entry');

                await isSaidInTripOnly();
            });
        });

        it('which is the open pot, if the user approved the card there', async () => {
            await comeBackToTheCard();
            await openPot('Trip');
            ai.willAnswer(calls(['resetChangeSet', {}]), says('The entry was changed.'));

            await approveInVain();

            await waitFor(() => expect(boxes()).toEqual([NOT_SAVED]));
            await openPot('Home pot');
            await tabSays('Parsed entries will appear here for review');
            expect(boxes()).toEqual([]);
        });
    });

    describe('but not one that is saved, when the AI then keeps making calls that fail', () => {
        it('the tab says only that the changes are saved', async () => {
            await comeBackToTheCard();
            ai.willAnswer(badCall(), badCall(), badCall());

            fireEvent.click(await card());

            await waitFor(() => expect(ai.requests).toHaveLength(4));
            await wait(1200); // the proposal is cleared
            expect(boxes()).toEqual([IS_SAVED]);
            expect(await coffee()).toBe(550);
        });

        it('the same if it had begun something new', async () => {
            await comeBackToTheCard();
            ai.willAnswer(calls(['resetChangeSet', {}], changeCoffee(6)), badCall(), badCall(), badCall());

            fireEvent.click(await card());

            await waitFor(() => expect(ai.requests).toHaveLength(5));
            await tabSays(`${IS_SAVED} Nothing is waiting for your approval.`);
            expect(boxes()).toEqual([]);
        });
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
        tabDoesNotSay(/Executing/, /Applying/);
        expect(screen.getByText('Review and approve to apply').className).toContain('invisible');
        expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
        expect(screen.queryByPlaceholderText(/Paste notes/)).toBeNull();
    }
    await act(async () => finish());

    await tabSays(IS_SAVED);
    expect(await coffee()).toBe(550);
    await waitFor(() => expect(ai.toldDecisions()).toEqual([{ success: true, message: expect.any(String) }]));
});
