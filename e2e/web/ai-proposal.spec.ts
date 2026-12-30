/**
 * The AI never writes to the ledger without the user's approval.
 *
 * The AI API is mocked; everything else is the real Agent tab: the chat
 * transport, tool handling, the review widget and its buttons, and the database.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { openApp, query, execute, snapshot, wrongBalances, LEDGER_TABLES } from './app';
import { mockAiApi, toolCalls, text } from './ai-mock';
import { balanceHeading } from '../ui';

async function groceriesId(page: Page) {
    const [row] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    return String(row.id);
}

/** What a model does for "Groceries 45.50 at Loblaws, beer 12": look up categories, propose two expenses, ask for review. */
function proposeTwoExpenses(categoryId: string) {
    const expense = (amount: number, merchant: string) => ({
        toolName: 'createTransactionChangeRequest',
        input: { type: 'EXPENSE', amount, merchant, description: merchant, categoryId },
    });
    return [
        toolCalls({ toolName: 'getCategories', input: {} }),
        toolCalls(expense(45.5, 'Loblaws'), expense(12, 'Beer Store')),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } }),
        text('Added both expenses.'),
    ];
}

/** The proposal as saved before, now with what the user decided on it. */
const decided = (proposal: Awaited<ReturnType<typeof snapshot>>, rejection_reason: string | null) => ({
    ...proposal,
    changesets: [{ ...proposal.changesets[0], status: 'rejected', rejection_reason, reviewed_at: expect.any(String) }],
});

async function askTheAgent(page: Page, note: string) {
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill(note);
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByText('Groceries and beer')).toBeVisible();
    await expect(page.getByText('Loblaws', { exact: true })).toBeVisible();
}

test('nothing is written while the proposal waits for review, and approving applies it', async ({ page }) => {
    await openApp(page);
    await expect(balanceHeading(page)).toHaveText('CA$0.00');
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    await mockAiApi(page, proposeTwoExpenses(await groceriesId(page)));

    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');

    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);
    expect(await query(page, 'SELECT status FROM changesets')).toEqual([{ status: 'pending_approval' }]);

    await page.getByRole('button', { name: 'check Approve' }).click();

    await expect.poll(() => query(page, 'SELECT merchant, amount FROM transactions ORDER BY merchant')).toEqual([
        { merchant: 'Beer Store', amount: 1200 },
        { merchant: 'Loblaws', amount: 4550 },
    ]);
    expect(await query(page, 'SELECT balance FROM accounts')).toEqual([{ balance: -5750 }]);
    expect(await query(page, 'SELECT status FROM changesets')).toEqual([{ status: 'approved' }]);
    expect(await wrongBalances(page)).toEqual([]);

    // Home shows the new balance without restarting the app, and so does the pot list.
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText('-CA$57.50');
    await page.getByRole('button', { name: /Current Pot/ }).click();
    await expect(page.getByRole('button', { name: /Our Pot -CA\$57\.50/ })).toBeVisible();
});

test('discarding the proposal leaves the ledger unchanged and keeps the proposal, as rejected', async ({ page }) => {
    await openApp(page);
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    const requests = await mockAiApi(page, proposeTwoExpenses(await groceriesId(page)));
    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    const proposal = await snapshot(page, ['changesets', 'change_requests']);
    const requestsBefore = requests.length;

    await page.getByRole('button', { name: 'Reject this suggestion' }).click();

    await expect(page.getByText('Groceries and beer')).toBeHidden();
    // The app tells the AI about the decision; check after that, so a late write would show.
    await expect.poll(() => requests.length).toBeGreaterThan(requestsBefore);
    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);
    await expect.poll(() => snapshot(page, ['changesets', 'change_requests'])).toEqual(decided(proposal, null));
    expect(proposal.change_requests).toHaveLength(2);
});

test('asking for changes leaves the ledger unchanged and keeps the proposal, with what the user asked for', async ({ page }) => {
    await openApp(page);
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    const requests = await mockAiApi(page, proposeTwoExpenses(await groceriesId(page)));
    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    const proposal = await snapshot(page, ['changesets', 'change_requests']);
    const requestsBefore = requests.length;

    await page.getByRole('button', { name: 'Request Changes' }).click();
    await page.getByPlaceholder('Tell the AI what to change...').fill('The beer was 15');
    await page.getByRole('button', { name: 'Send' }).click();

    await expect.poll(() => requests.length).toBeGreaterThan(requestsBefore);
    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);
    await expect.poll(() => snapshot(page, ['changesets', 'change_requests'])).toEqual(decided(proposal, 'The beer was 15'));
});

test('after leaving the tab and coming back, the AI gets what the user asks for and the next card shows its new suggestion', async ({ page }) => {
    await openApp(page);
    const categoryId = await groceriesId(page);
    const loblaws = (amount: number) => toolCalls(
        { toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount, merchant: 'Loblaws', description: 'Loblaws', categoryId } },
        { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } },
    );
    const requests = await mockAiApi(page, [
        loblaws(45.5),
        // It starts again, as the mock cannot know the id of the first suggestion.
        toolCalls({ toolName: 'resetChangeSet', input: {} }),
        loblaws(54.5),
        text('Added the groceries.'),
    ]);
    const card = page.getByRole('list', { name: 'What will happen if you approve' });
    await askTheAgent(page, 'Groceries 45.50 at Loblaws');
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toBeVisible();
    await page.getByRole('link', { name: /Agent/ }).click();
    await expect(card).toContainText('CA$45.50');
    expect(requests).toHaveLength(1);

    await page.getByRole('button', { name: 'Request Changes' }).click();
    await page.getByPlaceholder('Tell the AI what to change...').fill('It was 54.50');
    await page.getByRole('button', { name: 'Send' }).click();

    await expect(card).toContainText('CA$54.50');
    await expect(card.getByRole('listitem')).toHaveCount(1);
    expect(requests).toHaveLength(3);
    expect(JSON.stringify(requests[1])).toContain('It was 54.50');
    expect(JSON.stringify(requests[1])).toContain('Groceries 45.50 at Loblaws'); // still the same conversation

    // The same for Approve.
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toBeVisible();
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByRole('button', { name: 'check Approve' }).click();
    await expect.poll(() => requests.length).toBe(4);
    expect(JSON.stringify(requests[3])).toContain('approved and applied successfully');
    expect(await query(page, 'SELECT merchant, amount FROM transactions')).toEqual([{ merchant: 'Loblaws', amount: 5450 }]);
    expect(await query(page, 'SELECT status FROM changesets ORDER BY id')).toEqual([{ status: 'rejected' }, { status: 'approved' }]);
    expect(await wrongBalances(page)).toEqual([]);
});

test('a request that hangs never locks the tab, and one without a connection can be sent again: what the user typed is kept', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await openApp(page);
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    const categoryId = await groceriesId(page);
    const loblaws = (amount: number) => toolCalls(
        { toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount, merchant: 'Loblaws', description: 'Loblaws', categoryId } },
        { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } },
    );
    const requests = await mockAiApi(page, [
        loblaws(45.5),
        // It starts again, as the mock cannot know the id of the first suggestion.
        toolCalls({ toolName: 'resetChangeSet', input: {} }),
        loblaws(54.5),
        loblaws(12),
    ]);
    const card = page.getByRole('list', { name: 'What will happen if you approve' });
    const note = page.getByPlaceholder(/Paste notes/);

    await page.route('**/api/chat', () => {}, { times: 1 }); // never answered
    await page.getByRole('link', { name: /Agent/ }).click();
    await note.fill('Groceries 45.50 at Loblaws');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByText('Proposing')).toBeVisible();
    await expect(note).toBeDisabled();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();

    await expect(page.getByText('Your note is back in the text field. Tap Parse to send it again.')).toBeVisible();
    await expect(note).toHaveValue('Groceries 45.50 at Loblaws');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(card).toContainText('CA$45.50');

    await page.route('**/api/chat', (route) => route.abort('internetdisconnected'), { times: 1 });
    await page.getByRole('button', { name: 'Request Changes' }).click();
    await page.getByPlaceholder('Tell the AI what to change...').fill('It was 54.50');
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    await expect(page.getByText('The AI could not be reached.')).toBeVisible();
    await expect(page.getByText('Your message and the suggestion are kept:')).toBeVisible();
    await expect(page.getByText('“It was 54.50”')).toBeVisible();
    await page.getByRole('button', { name: 'Send again' }).click();
    await expect(card).toContainText('CA$54.50');
    await expect(card.getByRole('listitem')).toHaveCount(1);
    expect(requests).toHaveLength(3); // the AI got the note once, and then what to change
    expect(JSON.stringify(requests[0]).split('Groceries 45.50 at Loblaws')).toHaveLength(2);
    expect(JSON.stringify(requests[1])).toContain('It was 54.50');
    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);

    // After an approval there is nothing to stop: the next note does not wait for the AI.
    await page.route('**/api/chat', () => {}, { times: 1 });
    await page.getByRole('button', { name: 'check Approve' }).click();
    await expect(page.getByText('The changes you approved are saved.')).toBeVisible();
    await page.waitForTimeout(1200); // the proposal is cleared
    await expect(page.getByText('Proposing')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeHidden();
    await note.fill('And 12 more');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(card).toContainText('CA$12.00');
    expect(requests).toHaveLength(4);
    expect(JSON.stringify(requests[3])).toContain('approved and applied successfully');
});

test('when the phone cannot save an approval, the tab always says so, whatever the AI does next', async ({ page }, testInfo) => {
    await openApp(page);
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    const categoryId = await groceriesId(page);
    await execute(page, `CREATE TRIGGER no_space BEFORE INSERT ON transactions BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END;`);
    const loblaws = toolCalls(
        { toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 45.5, merchant: 'Loblaws', description: 'Loblaws', categoryId } },
        { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } },
    );
    const refused = () => toolCalls({ toolName: 'updateTransactionChangeRequest', input: { transactionId: 'temp-unknown', amount: 45.5 } });
    const afterFailure = {
        'the AI only answers': [text('The phone has no space left.')],
        'the AI drops its draft': [toolCalls({ toolName: 'resetChangeSet', input: {} }), text('The phone has no space left.')],
        'the AI tries again in vain': [refused(), refused(), refused()],
        'the AI suggests it again': [toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } })],
    };
    const requests = await mockAiApi(page, Object.values(afterFailure).flatMap((replies) => [loblaws, ...replies]));
    let expected = 0;

    for (const [what, replies] of Object.entries(afterFailure)) {
        await askTheAgent(page, 'Groceries 45.50 at Loblaws');
        await page.getByRole('button', { name: 'check Approve' }).click();

        expected += 1 + replies.length;
        await expect.poll(() => requests.length).toBe(expected);
        await page.waitForTimeout(600); // the time after which a failed proposal is the AI's to correct
        await expect(page.getByText(/^The changes could not be saved\./)).toBeVisible();
        const path = testInfo.outputPath(`${what}.png`);
        await page.screenshot({ path });
        await testInfo.attach(what, { path, contentType: 'image/png' });
        // The next round starts without the draft of this one.
        await openApp(page);
    }
    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);
});

test('changes and the request for approval in one AI step: the card shows what approving writes', async ({ page }) => {
    await openApp(page);
    const categoryId = await groceriesId(page);
    const expense = (amount: number, merchant: string) => ({
        toolName: 'createTransactionChangeRequest',
        input: { type: 'EXPENSE', amount, merchant, description: merchant, categoryId },
    });
    await mockAiApi(page, [
        toolCalls(expense(45.5, 'Loblaws')),
        // A second expense and the request for approval in the same step.
        toolCalls(expense(12, 'Beer Store'), { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } }),
        text('Added both expenses.'),
    ]);

    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    await expect(page.getByText('2 changes')).toBeVisible();
    await expect(page.getByText('Beer Store', { exact: true })).toBeVisible();
    expect(await query(page, 'SELECT COUNT(*) AS saved FROM change_requests')).toEqual([{ saved: 2 }]);

    await page.getByRole('button', { name: 'check Approve' }).click();

    await expect.poll(() => query(page, 'SELECT merchant, amount FROM transactions ORDER BY merchant')).toEqual([
        { merchant: 'Beer Store', amount: 1200 },
        { merchant: 'Loblaws', amount: 4550 },
    ]);
    expect(await wrongBalances(page)).toEqual([]);
});

test('a change the AI makes after asking for approval, in the same step, is not added: the card shows what approving writes', async ({ page }) => {
    await openApp(page);
    const categoryId = await groceriesId(page);
    const expense = (amount: number, merchant: string) => ({
        toolName: 'createTransactionChangeRequest',
        input: { type: 'EXPENSE', amount, merchant, description: merchant, categoryId },
    });
    const requests = await mockAiApi(page, [
        toolCalls(expense(45.5, 'Loblaws'), { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } }, expense(12, 'Beer Store')),
        text('Added the groceries.'),
    ]);

    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    await expect.poll(() => query(page, `SELECT status FROM changesets`)).toEqual([{ status: 'pending_approval' }]);
    await expect(page.getByText('1 change', { exact: true })).toBeVisible();
    await expect(page.getByText('Beer Store', { exact: true })).toBeHidden();
    expect(await query(page, 'SELECT COUNT(*) AS saved FROM change_requests')).toEqual([{ saved: 1 }]);

    await page.getByRole('button', { name: 'check Approve' }).click();

    await expect.poll(() => query(page, 'SELECT merchant, amount FROM transactions')).toEqual([{ merchant: 'Loblaws', amount: 4550 }]);
    // The AI is told the beer was not added, so it can propose it after the decision.
    await expect.poll(() => requests.length).toBe(2);
    expect(JSON.stringify(requests[1])).toContain("waiting for the user's decision");
});

test('a reset the AI asks for after asking for approval, in the same step, is refused: the card stays for the user to decide', async ({ page }) => {
    await openApp(page);
    const categoryId = await groceriesId(page);
    const requests = await mockAiApi(page, [
        toolCalls(
            { toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 45.5, merchant: 'Loblaws', description: 'Loblaws', categoryId } },
            { toolName: 'confirmChangeSet', input: { title: 'Groceries and beer' } },
            { toolName: 'resetChangeSet', input: {} },
        ),
        text('Added the groceries.'),
    ]);

    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    await expect.poll(() => query(page, `SELECT status FROM changesets`)).toEqual([{ status: 'pending_approval' }]);
    await expect(page.getByText('1 change', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'check Approve' }).click();

    await expect.poll(() => query(page, 'SELECT merchant, amount FROM transactions')).toEqual([{ merchant: 'Loblaws', amount: 4550 }]);
    // The request for approval gets its result, and the AI is told why the reset was refused.
    await expect.poll(() => requests.length).toBe(2);
    expect(JSON.stringify(requests[1])).toContain("waiting for the user's decision");
});

test('a double tap on Approve saves the expenses once, and the AI is told only that they were approved', async ({ page }) => {
    await openApp(page);
    const requests = await mockAiApi(page, proposeTwoExpenses(await groceriesId(page)));
    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    const requestsBefore = requests.length;

    await page.getByRole('button', { name: 'check Approve' }).evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
    });

    await expect(page.getByText('The changes you approved are saved.')).toBeVisible();
    await page.waitForTimeout(1200); // the proposal is cleared, so this is after anything the second tap did
    expect(await query(page, 'SELECT merchant, amount FROM transactions ORDER BY merchant')).toEqual([
        { merchant: 'Beer Store', amount: 1200 },
        { merchant: 'Loblaws', amount: 4550 },
    ]);
    expect(await query(page, 'SELECT status FROM changesets')).toEqual([{ status: 'approved' }]);
    expect(await wrongBalances(page)).toEqual([]);
    expect(requests).toHaveLength(requestsBefore + 1);
    expect(JSON.stringify(requests[requestsBefore])).toContain('approved and applied successfully');
});

/** A screenshot once the screen's animations have finished. */
async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.describe('an expense the AI says a member paid', () => {
    test.use({ viewport: { width: 360, height: 780 } });

    test('is shown as "Pot will reimburse", then owed to them until reimbursed', async ({ page }, testInfo) => {
        await openApp(page);
        const [pot] = await query(page, 'SELECT id FROM accounts');
        const stamp = new Date().toISOString();
        await execute(page, `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
            VALUES ('member-ken', '${pot.id}', 'Ken', 'member', 0, '${stamp}', '${stamp}');`);
        await openApp(page);
        const categoryId = await groceriesId(page);
        await mockAiApi(page, [
            toolCalls({ toolName: 'getMembers', input: {} }),
            toolCalls({
                toolName: 'createTransactionChangeRequest',
                input: { type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId, memberId: 'member-ken' },
            }),
            toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Ken paid for lunch' } }),
            text('Added the lunch Ken paid for.'),
        ]);

        await page.getByRole('link', { name: /Agent/ }).click();
        await page.getByPlaceholder(/Paste notes/).fill('Ken paid 25 for lunch');
        await page.getByRole('button', { name: /Parse/ }).click();

        await expect(page.getByText('Paid by Ken · Pot will reimburse')).toBeVisible();
        await attachScreenshot(page, testInfo, '360-proposal-card-member-paid');

        await page.getByRole('button', { name: 'check Approve' }).click();
        await expect.poll(() => query(page, `SELECT member_id, amount, status FROM transactions`)).toEqual([
            { member_id: 'member-ken', amount: 2500, status: 'pending_reimbursement' },
        ]);
        expect(await wrongBalances(page)).toEqual([]);

        // The web build keeps the database in memory until the app saves it, so stay in the app.
        await page.getByRole('link', { name: /Home/ }).click();
        const owedOnHome = page.getByRole('main').getByText('To be paid back CA$25.00');
        await owedOnHome.evaluate((row) => row.scrollIntoView({ block: 'center' })); // clear of the bottom bar
        await expect(page.getByRole('main').getByText('Needs to top up')).toHaveCount(0);
        await attachScreenshot(page, testInfo, '360-home-to-be-paid-back');

        await page.getByRole('link', { name: /Settings/ }).click();
        await page.getByRole('button', { name: /Manage Members/ }).click();
        await page.getByText('Ken', { exact: true }).click();
        const reimburse = page.getByRole('button', { name: 'Reimburse CA$25.00' });
        await expect(reimburse).toBeInViewport();
        await attachScreenshot(page, testInfo, '360-member-detail-owed');
        await reimburse.click();
        await expect.poll(() => query(page, `SELECT status FROM transactions`)).toEqual([{ status: 'reimbursed' }]);
    });
});
