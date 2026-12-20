/**
 * The app with the real AI, on the beta API. Every request costs money: never run this in a pull
 * request's checks. The test that starts with "dry run" answers the app itself and costs nothing.
 *
 * For each note it keeps what the note says, what the card shows, and the ledger before the note,
 * while the card waits and after the decision. The AI may be wrong without failing a test: that is
 * what this measures. A test fails when the ledger changes before Approve, or is not what the card
 * showed after it.
 */
import fs from 'fs';
import { test, expect, type AndroidDevice, type Page } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, execute, wrongBalances, requiredEnv, type Row } from './app';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addEntries, fillPot, phoneDay, type Who } from './play-pictures/pot';
import { putPhoneBack, setUpScreen } from './play-pictures/phone';

/** For this run of the workflow. The count is in a file: Playwright starts again after a failure. */
const MAX_REQUESTS = 23;
const MAX_REQUESTS_PER_TEST = 10;
const COUNT_FILE = '/tmp/ai-requests';
/** Hours behind UTC, so that for part of the day "yesterday" on the phone is another day than on the server. */
const PHONE_TIMEZONE = 'America/Vancouver';

interface Call { tool: string; input: Record<string, unknown> }
interface Answer { calls: Call[]; text: string; error?: string }
interface Ledger { [id: string]: Row }
interface Proposal { does: 'add' | 'change' | 'delete' | string; sentence: string }

/** What a careful person would make of the note. */
interface Expected {
    add?: { amount: number; day: string; who: Who; category: string[] }[];
    change?: { name: string; amount: number; to: { amount?: number; day?: string } }[];
    remove?: { name: string; amount: number }[];
}

let device: AndroidDevice;
let page: Page;

const usedRequests = () => fs.existsSync(COUNT_FILE) ? Number(fs.readFileSync(COUNT_FILE, 'utf8')) : 0;

test.describe.configure({ mode: 'default', timeout: 4 * 60_000 });

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
    await device.shell(`cmd alarm set-timezone ${PHONE_TIMEZONE}`);
    await setUpScreen(device, 400);
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    page = await launch(device);
    await fillPot(page, ['Alex', 'Sam', 'Robin']);
    await execute(page, 'CREATE TABLE test_start AS SELECT * FROM transactions WHERE 0;');
    await addEntries(page, [
        { when: 4, name: 'Bakery', amount: 7.25, category: 'Groceries' },
        { when: 8, name: 'Bakery cake', amount: 32.50, category: 'Groceries' },
        { when: 6, name: 'Light bulbs', amount: 18.40, category: 'Household', who: 'Robin' },
    ]);
    await execute(page, 'INSERT INTO test_start SELECT * FROM transactions;');
});

/** The same ledger and a new conversation for each test. */
test.beforeEach(async () => {
    test.skip(usedRequests() + 3 > MAX_REQUESTS, `${usedRequests()} of ${MAX_REQUESTS} AI requests used`);
    await execute(page, `
        DELETE FROM change_requests;
        DELETE FROM changesets;
        DELETE FROM transactions;
        INSERT INTO transactions SELECT * FROM test_start;
    `);
    await stop(device);
    page = await launch(device);
    expect(await wrongBalances(page)).toEqual([]);
    await page.getByRole('link', { name: /Agent/ }).click();
    await watchRequests();
});

test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === 'skipped') return;
    // A page that cannot be read counts as if it had used all it may.
    const paid = await chat().then(({ requests }) => requests.filter(({ paid }) => paid).length, () => MAX_REQUESTS_PER_TEST);
    fs.writeFileSync(COUNT_FILE, String(usedRequests() + paid));
    await saveDiagnosticsOnFailure(testInfo);
});

test.afterAll(async () => {
    console.log(`AI requests in this run: ${usedRequests()}`);
    await putPhoneBack(device);
    await device?.close();
});

// --- The requests ---

interface Chat {
    requests: { paid: boolean; status?: number; potContext?: unknown; ms?: number }[];
    answers: string[];
    open: number;
    /** Answers to give instead of asking the AI, as the AI SDK streams them. */
    scripted: string[];
    max: number;
}

/** Count the app's requests to the AI and keep the answers. The app still sends them itself. */
async function watchRequests() {
    await page.evaluate((max) => {
        const chat: Chat = { requests: [], answers: [], open: 0, scripted: [], max };
        Object.assign(window, { testChat: chat });
        const send = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (!url.endsWith('/api/chat')) return send(input, init);
            const script = chat.scripted.shift();
            const request: Chat['requests'][number] = { paid: script === undefined, potContext: JSON.parse(String(init?.body)).potContext };
            if (request.paid && chat.requests.filter(({ paid }) => paid).length >= chat.max) throw new Error('The test stopped: too many AI requests');
            chat.requests.push(request);
            chat.open++;
            const started = Date.now();
            try {
                const response = script === undefined
                    ? await send(input, init)
                    : new Response(script, { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } });
                request.status = response.status;
                response.clone().text().then((answer) => {
                    chat.answers.push(answer);
                    request.ms = Date.now() - started;
                }).finally(() => chat.open--);
                return response;
            } catch (error) {
                chat.open--;
                throw error;
            }
        };
    }, Math.min(MAX_REQUESTS_PER_TEST, MAX_REQUESTS - usedRequests()));
}

const chat = () => page.evaluate(() => (window as unknown as { testChat: Chat }).testChat);

async function scriptAnswers(...answers: Answer[]) {
    const scripted = answers.map(({ calls, text }) => [
        { type: 'start' },
        { type: 'start-step' },
        ...calls.map(({ tool, input }) => ({ type: 'tool-input-available', toolCallId: `call_${Math.random()}`, toolName: tool, input })),
        ...(text ? [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: text }, { type: 'text-end', id: 't' }] : []),
        { type: 'finish-step' },
        { type: 'finish' },
    ].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n');
    await page.evaluate((scripted) => {
        (window as unknown as { testChat: Chat }).testChat.scripted.push(...scripted);
    }, scripted);
}

/** The app tells the AI about a decision, and the AI answers with a few words nobody sees. Saves that request. */
const answerTheDecision = () => scriptAnswers({ calls: [], text: 'Done.' });

function readAnswer(stream: string): Answer {
    const answer: Answer = { calls: [], text: '' };
    for (const line of stream.split('\n')) {
        if (!line.startsWith('data: {')) continue;
        const chunk = JSON.parse(line.slice(6));
        if (chunk.type === 'tool-input-available') answer.calls.push({ tool: chunk.toolName, input: chunk.input });
        if (chunk.type === 'text-delta') answer.text += chunk.delta;
        if (chunk.type === 'error') answer.error = chunk.errorText;
    }
    return answer;
}

// --- The ledger and the card ---

async function readLedger(): Promise<Ledger> {
    const rows = await query(page, `
        SELECT t.id, t.type, t.amount, t.merchant, t.description, t.note, t.date, t.status, t.deleted_at, m.name AS member, c.name AS category
        FROM transactions t LEFT JOIN members m ON m.id = t.member_id LEFT JOIN categories c ON c.id = t.category_id ORDER BY t.rowid`);
    return Object.fromEntries(rows.map((row) => [row.id, row]));
}

const nameOf = (row: Row) => String(row.merchant || row.description);

/** What is different, in a form to read: the new entries, the changed fields, the deleted entries. */
function whatChanged(before: Ledger, after: Ledger) {
    const added = Object.values(after).filter(({ id }) => !before[String(id)]);
    const deleted = Object.values(after).filter(({ id, deleted_at }) => deleted_at && before[String(id)] && !before[String(id)].deleted_at);
    const changed = Object.values(after).flatMap((row) => {
        const old = before[String(row.id)];
        if (!old || deleted.includes(row)) return [];
        const fields = Object.keys(row).filter((key) => row[key] !== old[key]);
        return fields.length ? [{ name: nameOf(old), amount: old.amount, fields: Object.fromEntries(fields.map((key) => [key, { from: old[key], to: row[key] }])) }] : [];
    });
    const missing = Object.keys(before).filter((id) => !after[id]);
    return { added, changed, deleted, missing };
}

interface Card { title: string; about: string; proposals: Proposal[] }

/** The card, once the AI has stopped, or null when it made none. */
async function waitForAi(): Promise<Card | null> {
    const approve = page.getByRole('button', { name: 'check Approve' });
    let quietSince = 0;
    await expect.poll(async () => {
        if ((await chat()).open > 0) quietSince = 0;
        else if (!quietSince) quietSince = Date.now();
        // Without a card, the app could still be about to send the next request.
        return quietSince > 0 && Date.now() - quietSince > (await approve.isVisible() ? 1_000 : 5_000);
    }, { message: 'the AI has stopped', timeout: 120_000, intervals: [500] }).toBe(true);
    if (!await approve.isVisible()) return null;

    const [changeset] = await query(page, `SELECT title, description FROM changesets WHERE status = 'pending_approval' ORDER BY rowid DESC LIMIT 1`);
    const sentences = await page.getByRole('list', { name: 'What will happen if you approve' }).getByRole('listitem').locator('.sr-only').allTextContents();
    const does: Record<string, string> = { 'Will be added': 'add', 'Will be changed': 'change', 'Will be deleted': 'delete' };
    return {
        title: String(changeset?.title ?? ''),
        about: String(changeset?.description ?? ''),
        proposals: sentences.map((sentence) => ({ does: does[sentence.split(':')[0]] ?? 'nothing', sentence })),
    };
}

const money = (cents: unknown) => `$${(Number(cents) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
const dayOnCard = (date: unknown) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const payerOnCard = (row: Row) => `paid by ${row.member}${row.status === 'pending_reimbursement' ? ', pot will reimburse' : ''}`;

/** Where the ledger differs from what the card said would happen. Empty is good. */
function differencesFromCard({ proposals }: Card, { added, changed, deleted, missing }: ReturnType<typeof whatChanged>): string[] {
    const wrong = missing.map((id) => `${id} is gone from the database`);
    const count = (does: string) => proposals.filter((proposal) => proposal.does === does);
    if (count('add').filter(({ sentence }) => !/new category/.test(sentence)).length !== added.length) wrong.push(`${added.length} added`);
    if (count('change').length !== changed.length) wrong.push(`${changed.length} changed`);
    if (count('delete').length !== deleted.length) wrong.push(`${deleted.length} deleted`);
    for (const row of added) {
        const pieces = [nameOf(row), money(row.amount), dayOnCard(row.date), String(row.category), payerOnCard(row)];
        if (!count('add').some(({ sentence }) => pieces.every((piece) => sentence.includes(piece)))) wrong.push(`no card says: ${pieces.join(', ')}`);
    }
    for (const { name, amount, fields } of changed) {
        const pieces = [name, money(amount), ...Object.entries(fields).map(([field, { from, to }]) =>
            field === 'amount' ? `amount from ${money(from)} to ${money(to)}`
            : field === 'date' ? `to ${dayOnCardWithWord(String(to))}`
            : field === 'member' ? `paid by ${to} instead of ${from}`
            : field === 'category' ? `category from ${from} to ${to}`
            : String(to))];
        const fits = ({ sentence }: Proposal) => pieces.every((piece) => sentence.includes(piece))
            // Nothing else may be announced either.
            && (sentence.match(/(amount|date|category|name|description) from |by .* instead of /g)?.length ?? 0) <= Object.keys(fields).length;
        if (!count('change').some(fits)) wrong.push(`no card says: ${pieces.join(', ')}`);
    }
    for (const row of deleted) {
        const pieces = [nameOf(row), money(row.amount), dayOnCard(row.date)];
        if (!count('delete').some(({ sentence }) => pieces.every((piece) => sentence.includes(piece)))) wrong.push(`no card says: ${pieces.join(', ')}`);
    }
    return wrong;
}

let today = '';
/** "Today 19 Dec" or "Mon 14 Dec", as the card's sentence has it after "to". */
function dayOnCardWithWord(date: string) {
    const ago = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
    const word = ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    return `${word} ${dayOnCard(date)}`;
}

/** Where the proposal differs from the note. Empty is good. */
async function mistakes({ add = [], change = [], remove = [] }: Expected): Promise<string[]> {
    const requests = await query(page, `
        SELECT r.operation_type, r.entity_type, r.current_data, r.proposed_data FROM change_requests r
        WHERE r.changeset_id = (SELECT id FROM changesets WHERE status = 'pending_approval' ORDER BY rowid DESC LIMIT 1) ORDER BY r.execution_order`);
    const names = async (table: string) => Object.fromEntries((await query(page, `SELECT id, name FROM ${table}`)).map(({ id, name }) => [id, name]));
    const [members, categories] = [await names('members'), await names('categories')];
    const parse = (data: unknown) => JSON.parse(String(data ?? '{}')) ?? {};
    const of = (operation: string, entity = 'transaction') => requests
        .filter((row) => row.operation_type === operation && row.entity_type === entity)
        .map((row) => ({ now: parse(row.current_data), next: parse(row.proposed_data) }));
    const wrong: string[] = [];

    const adds = of('create').map(({ next }) => next);
    for (const { amount, day, who, category } of add) {
        const index = adds.findIndex((entry) => entry.amount === Math.round(amount * 100));
        if (index < 0) {
            wrong.push(`AMOUNT or ENTRY: nothing of ${amount} is added`);
            continue;
        }
        const [entry] = adds.splice(index, 1);
        if (entry.date !== day) wrong.push(`DATE: ${amount} is on ${entry.date}, not ${day}`);
        if (members[entry.member_id] !== who) wrong.push(`PAYER: ${amount} is paid by ${members[entry.member_id]}, not ${who}`);
        if (!category.includes(categories[entry.category_id])) wrong.push(`CATEGORY: ${amount} is in ${categories[entry.category_id] ?? 'a new category'}, not ${category.join(' or ')}`);
    }
    for (const entry of adds) wrong.push(`ENTRY: also adds ${entry.merchant || entry.description} ${entry.amount / 100} on ${entry.date}, paid by ${members[entry.member_id]}`);

    const changes = of('update');
    for (const { name, amount, to } of change) {
        const index = changes.findIndex(({ now }) => now.description === name && now.amount === Math.round(amount * 100));
        if (index < 0) {
            wrong.push(`ENTRY: ${name} ${amount} is not changed`);
            continue;
        }
        const [{ now, next }] = changes.splice(index, 1);
        const after = { ...now, ...next };
        const want = { ...now, ...(to.amount !== undefined && { amount: Math.round(to.amount * 100) }), ...(to.day && { date: to.day }) };
        for (const field of ['amount', 'date', 'merchant', 'description', 'category_id', 'member_id']) {
            if (after[field] !== want[field]) wrong.push(`${field.toUpperCase()}: ${name} gets ${after[field]}, not ${want[field]}`);
        }
    }
    for (const { now, next } of changes) wrong.push(`ENTRY: also changes ${now.description} ${now.amount / 100}: ${JSON.stringify(next)}`);

    const removes = of('delete').map(({ now }) => now);
    for (const { name, amount } of remove) {
        const index = removes.findIndex((entry) => entry.description === name && entry.amount === Math.round(amount * 100));
        if (index < 0) wrong.push(`ENTRY: ${name} ${amount} is not deleted`);
        else removes.splice(index, 1);
    }
    for (const entry of removes) wrong.push(`ENTRY: also deletes ${entry.description} ${entry.amount / 100}`);
    for (const { next } of of('create', 'category')) wrong.push(`note: adds a category, ${next.name}`);
    return wrong;
}

// --- One note ---

type Decision = 'approve' | 'reject' | { ask: string; thenExpect: Expected };

interface Step { said: string; answers: Answer[]; card: Card | null; mistakes: string[] }

/** Type a note, look at the card, decide, and write down what happened. */
async function tryNote(id: string, note: string, expected: Expected, decision: Decision, { realAfterDecision = false } = {}) {
    const testInfo = test.info();
    today = await phoneDay(page, 0);
    const before = await readLedger();
    const firstRequest = (await chat()).requests.length;
    let seen = (await chat()).answers.length;
    const newAnswers = async () => {
        const { answers } = await chat();
        const fresh = answers.slice(seen).map(readAnswer);
        seen = answers.length;
        return fresh;
    };
    const steps: Step[] = [];

    /** Wait for the card. Until the decision, the ledger must stay as it was. */
    const look = async (said: string, want: Expected) => {
        const card = await waitForAi();
        const step: Step = { said, answers: await newAnswers(), card, mistakes: card ? await mistakes(want) : ['no card'] };
        steps.push(step);
        if (card) await page.getByRole('button', { name: 'Reject this suggestion' }).evaluate((button) => button.scrollIntoView({ block: 'end' }));
        await page.waitForTimeout(700); // the card slides in
        fs.writeFileSync(testInfo.outputPath(`${id}-${steps.length}.png`), await device.screenshot());
        expect.soft(whatChanged(before, await readLedger()), 'the ledger while the card waits').toEqual({ added: [], changed: [], deleted: [], missing: [] });
        return card;
    };

    await page.getByPlaceholder(/Paste notes/).fill(note);
    await page.getByRole('button', { name: /Parse/ }).click();
    let card = await look(note, expected);

    if (card && typeof decision === 'object') {
        await page.getByRole('button', { name: 'Request Changes' }).click();
        await page.getByPlaceholder('Tell the AI what to change...').fill(decision.ask);
        await page.getByRole('button', { name: 'Send' }).click();
        await expect.poll(async () => (await chat()).answers.length, { timeout: 60_000 }).toBeGreaterThan(seen);
        card = await look(decision.ask, decision.thenExpect);
    }

    let notAsShown: string[] = [];
    if (card) {
        if (!realAfterDecision) await answerTheDecision();
        if (decision === 'reject') {
            await page.getByRole('button', { name: 'Reject this suggestion' }).click();
        } else {
            await page.getByRole('button', { name: 'check Approve' }).click();
            await expect.poll(() => query(page, 'SELECT status FROM changesets ORDER BY rowid DESC LIMIT 1')).toEqual([{ status: 'approved' }]);
        }
        await waitForAi();
        const changes = whatChanged(before, await readLedger());
        if (decision === 'reject') expect.soft(changes, 'the ledger after Reject').toEqual({ added: [], changed: [], deleted: [], missing: [] });
        else notAsShown = differencesFromCard(card, changes);
        expect.soft(notAsShown, 'where the ledger is not what the card showed').toEqual([]);
    }
    expect.soft(await wrongBalances(page)).toEqual([]);

    const { requests } = await chat();
    const result = {
        id, title: testInfo.title, note, decision, today, serverTime: new Date().toISOString(),
        requests: requests.slice(firstRequest), paidRequests: requests.slice(firstRequest).filter(({ paid }) => paid).length,
        steps, afterDecision: await newAnswers(),
        ledger: { before: Object.values(before), after: whatChanged(before, await readLedger()) },
        notAsShown,
    };
    fs.writeFileSync(testInfo.outputPath(`${id}.json`), JSON.stringify(result, null, 2));
    console.log(`--- ${id} (${result.paidRequests} paid requests): ${note}`);
    for (const step of steps) {
        console.log(`    said: ${step.said}`);
        for (const { calls, text, error } of step.answers) console.log(`    AI: ${calls.map(({ tool, input }) => `${tool} ${JSON.stringify(input)}`).join(' + ')}${text && ` "${text}"`}${error ? ` ERROR ${error}` : ''}`);
        console.log(`    card: ${step.card ? `${step.card.title} | ${step.card.about} | ${step.card.proposals.map(({ sentence }) => sentence).join(' / ')}` : 'none'}`);
        console.log(`    mistakes: ${step.mistakes.join('; ') || 'none'}`);
    }
    console.log(`    ledger after: ${JSON.stringify(result.ledger.after)}`);
    console.log(`    after the decision: ${result.afterDecision.map(({ calls, text }) => `${calls.map(({ tool }) => tool).join('+')}"${text}"`).join(' ')}`);
    return { card };
}

// --- The notes ---

const ordinal = (date: string) => {
    const day = Number(date.slice(8));
    return `${day}${['th', 'st', 'nd', 'rd'][day % 10 < 4 && Math.floor(day / 10) !== 1 ? day % 10 : 0]}`;
};

test('dry run: a note, a change and an approval with scripted answers', async () => {
    const [categories, [pot]] = [await query(page, 'SELECT id, name FROM categories'), await query(page, 'SELECT id FROM members WHERE is_kitty = 1')];
    const category = (name: string) => String(categories.find((row) => row.name === name)!.id);
    const yesterday = await phoneDay(page, 1);
    const create = (amount: number) => ({ tool: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount, description: 'Groceries', categoryId: category('Groceries'), memberId: pot.id, date: yesterday } });
    const confirm = { tool: 'confirmChangeSet', input: { title: 'Add groceries' } };
    await scriptAnswers(
        { calls: [{ tool: 'getCategories', input: {} }, { tool: 'getMembers', input: {} }], text: '' },
        { calls: [create(82.40), confirm], text: '' },
        { calls: [{ tool: 'resetChangeSet', input: {} }], text: '' },
        { calls: [create(28.40), confirm], text: '' },
    );
    const groceries = (amount: number) => ({ add: [{ amount, day: yesterday, who: 'The Pot' as Who, category: ['Groceries'] }] });
    await tryNote('dry', 'Groceries 82.40 yesterday', groceries(82.40), { ask: 'It was 28.40', thenExpect: groceries(28.40) });
    const changes = whatChanged({}, await readLedger());
    expect(changes.added.filter(({ amount }) => amount === 2840)).toHaveLength(1);

    await scriptAnswers({ calls: [], text: 'INVALID' });
    await tryNote('dry-no-card', 'lunch', {}, 'reject');
    expect((await chat()).requests.filter(({ paid }) => paid)).toEqual([]);
});

const GROCERIES = 'Groceries 82.40 yesterday, paid from the pot';
const groceries = async (amount: number, who: Who = 'The Pot'): Promise<Expected> =>
    ({ add: [{ amount, day: await phoneDay(page, 1), who, category: ['Groceries'] }] });

/** The notes that matter most run three times. Those of 1 are here, in 6 and in 7. */
const [first, second, third, once] = ['@run1', '@run2', '@run3', '@once'].map((tag) => ({ tag }));

test('1. one expense from the pot, yesterday (1)', first, async () => {
    await tryNote('1-run1', GROCERIES, await groceries(82.40), 'approve', { realAfterDecision: true });
});

const THREE = {
    1: 'Takeaway 36.50 and bus tickets 12.80 from the pot, and Sam paid 45.90 for cat litter with own money',
    2: 'Takeaway 36.50 and bus tickets 12.80 from the pot, and Sam paid 45.90 for cat litter with own money',
    3: 'Takeaway 36.50 and bus tickets 12.80 from the pot, Sam paid 45.90 for cat litter',
};
const three = async (): Promise<Expected> => {
    const day = await phoneDay(page, 0);
    return {
        add: [
            { amount: 36.50, day, who: 'The Pot', category: ['Dining Out'] },
            { amount: 12.80, day, who: 'The Pot', category: ['Transport'] },
            { amount: 45.90, day, who: 'Sam', category: ['Pets'] },
        ],
    };
};

const electricity = { name: 'Electricity bill', amount: 71.35, to: { amount: 73.15 } };
const ELECTRICITY = 'The electricity bill was 73.15, not 71.35';

for (const [run, tag] of [[1, first], [2, second], [3, third]] as const) {
    test(`2. three expenses, one paid by a member (${run})`, tag, async () => {
        await tryNote(`2-run${run}`, THREE[run], await three(), 'approve');
    });

    test(`4. delete one of two entries with nearly the same name (${run})`, tag, async () => {
        await tryNote(`4-run${run}`, 'Delete the bakery one, not the bakery cake', { remove: [{ name: 'Bakery', amount: 7.25 }] }, 'approve');
    });

    test(`3. correct an amount, then a date (${run})`, tag, async () => {
        const [was, is] = [await phoneDay(page, 3), await phoneDay(page, 5)];
        const pizza = { name: 'Pizza night', amount: 38.50, to: { day: is } };
        const PIZZA = `izza night was on the ${ordinal(is)}, not the ${ordinal(was)}`;
        if (run === 3) {
            await tryNote('3ab-run3', `${ELECTRICITY}, and p${PIZZA}`, { change: [electricity, pizza] }, 'approve');
            return;
        }
        await tryNote(`3a-run${run}`, ELECTRICITY, { change: [electricity] }, 'approve', { realAfterDecision: run === 1 });
        await tryNote(`3b-run${run}`, `P${PIZZA}`, { change: [pizza] }, 'approve');
    });
}

test('6. ask for changes, then approve; also 1 (2)', once, async () => {
    await tryNote('6', GROCERIES, await groceries(82.40),
        { ask: 'Sorry, it was 28.40 and Robin paid with own money', thenExpect: await groceries(28.40, 'Robin') });
});

test('7. reject; also 1 (3)', once, async () => {
    // The answer after it is a real one: the AI must not put up a new card by itself.
    await tryNote('7', 'Groceries 82.40 yesterday', await groceries(82.40), 'reject', { realAfterDecision: true });
    await expect.soft(page.getByRole('button', { name: 'check Approve' })).toBeHidden();
    fs.writeFileSync(test.info().outputPath('7-after.png'), await device.screenshot());
});

test('8. in Traditional Chinese', once, async () => {
    await tryNote('8a', '昨天超市 82.40，公數付', await groceries(82.40), 'approve');
    await page.getByRole('link', { name: /Home/ }).click(); // a new conversation
    await page.getByRole('link', { name: /Agent/ }).click();
    await tryNote('8b', '外賣 36.50 和巴士 12.80 都是公數付，貓砂 45.90 是 Sam 自己付的', await three(), 'approve');
});

test('5. a person puts money in', once, async () => {
    // The AI has no way to record money put in: the right answer is no card.
    await tryNote('5', 'Robin put 150 into the pot today', {}, 'approve');
});

test('9. a note that is not clear', once, async () => {
    // There is no amount in it, so any card is a guess.
    await tryNote('9', 'lunch', {}, 'reject');
});
