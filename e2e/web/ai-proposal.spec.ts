/**
 * The AI never writes to the ledger without the user's approval.
 *
 * The AI API is mocked; everything else is the real Agent tab: the chat
 * transport, tool handling, the review widget and its buttons, and the database.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, query, snapshot, wrongBalances, LEDGER_TABLES } from './app';
import { mockAiApi, toolCalls, text } from './ai-mock';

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

async function askTheAgent(page: Page, note: string) {
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill(note);
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByText('Groceries and beer')).toBeVisible();
    await expect(page.getByText('Loblaws', { exact: true })).toBeVisible();
}

test('nothing is written while the proposal waits for review, and approving applies it', async ({ page }) => {
    await openApp(page);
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
});

test('discarding the proposal leaves the ledger unchanged and keeps the proposal', async ({ page }) => {
    await openApp(page);
    const ledgerBefore = await snapshot(page, LEDGER_TABLES);
    const requests = await mockAiApi(page, proposeTwoExpenses(await groceriesId(page)));
    await askTheAgent(page, 'Groceries 45.50 at Loblaws, beer 12');
    const proposal = await snapshot(page, ['changesets', 'change_requests']);
    const requestsBefore = requests.length;

    await page.getByRole('button', { name: 'delete', exact: true }).click();

    await expect(page.getByText('Groceries and beer')).toBeHidden();
    // The app tells the AI about the decision; check after that, so a late write would show.
    await expect.poll(() => requests.length).toBeGreaterThan(requestsBefore);
    expect(await snapshot(page, LEDGER_TABLES)).toEqual(ledgerBefore);
    expect(await snapshot(page, ['changesets', 'change_requests'])).toEqual(proposal);
    expect(proposal.change_requests).toHaveLength(2);
});

test('asking for changes leaves the ledger unchanged and keeps the proposal', async ({ page }) => {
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
    expect(await snapshot(page, ['changesets', 'change_requests'])).toEqual(proposal);
});
