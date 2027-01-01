/**
 * Pots kept in yen (or any of the other currencies) show and take amounts in
 * that currency's own decimals and symbol, and changing a pot's currency
 * keeps every stored number as it is.
 */
import { test, expect, type Page } from '@playwright/test';
import { execute, openApp, query, snapshot, wrongBalances, LEDGER_TABLES } from './app';
import { mockAiApi, text, toolCalls } from './ai-mock';
import { addExpense, balanceHeading } from '../ui';

/** Today as the app stores it: YYYY-MM-DD on the phone's calendar. The UTC day can be in another month. */
const todayOnThePhone = () => new Date().toLocaleDateString('en-CA');

async function changeCurrency(page: Page, name: string) {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Name & Currency/ }).click();
    await page.getByRole('button', { name, exact: true }).click();
}

test('changing a pot to yen keeps every amount as stored and shows it in whole yen', async ({ page }) => {
    await openApp(page);
    await addExpense(page, { amount: '1234', merchant: 'Konbini', category: 'Groceries' });
    await expect(balanceHeading(page)).toHaveText('-CA$1,234.00');
    const before = await snapshot(page, LEDGER_TABLES);

    await changeCurrency(page, 'Japanese Yen');
    await expect(page.getByText('Amounts keep their numbers: CA$1,500 becomes JP¥1,500. Nothing is converted.')).toBeVisible();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(/Our Pot · JPY/)).toBeVisible();

    // Only the pot's currency (and its updated_at) changed.
    const after = await snapshot(page, LEDGER_TABLES);
    const sameNumbers = (tables: typeof before) => ({
        ...tables,
        accounts: tables.accounts.map((pot) => ({ id: pot.id, name: pot.name, emoji: pot.emoji, balance: pot.balance })),
    });
    expect(sameNumbers(after)).toEqual(sameNumbers(before));
    expect(await query(page, 'SELECT currency, balance FROM accounts')).toEqual([{ currency: 'JPY', balance: -123400 }]);
    expect(await query(page, 'SELECT amount FROM transactions')).toEqual([{ amount: 123400 }]);

    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText('-¥1,234');
});

test('an expense typed in yen is stored as whole yen and there is no decimal point to press', async ({ page }) => {
    await openApp(page);
    await changeCurrency(page, 'Japanese Yen');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText('¥0');

    await addExpense(page, { amount: '98765432', merchant: 'New house', category: 'Rent' });

    expect(await query(page, 'SELECT amount FROM transactions')).toEqual([{ amount: 9876543200 }]);
    await expect(balanceHeading(page)).toHaveText('-¥98,765,432');
    expect(await wrongBalances(page)).toEqual([]);

    await page.getByRole('button', { name: /Expense/ }).click();
    await expect(page.getByRole('button', { name: '0', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '.', exact: true })).toHaveCount(0);
});

test('a new pot can be kept in yen', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: /Current Pot/ }).click();
    await page.getByText('Create New Pot').click();
    await page.getByPlaceholder('e.g. Household Expenses').fill('Tokyo flat');
    await page.getByRole('button', { name: 'Japanese Yen', exact: true }).click();
    await page.getByRole('button', { name: 'Create Pot' }).click();

    await expect(balanceHeading(page)).toHaveText('¥0');
    expect(await query(page, `SELECT currency FROM accounts WHERE name = 'Tokyo flat'`)).toEqual([{ currency: 'JPY' }]);
});

test('the AI is told the pot is in yen and what day it is, and a yen amount with decimals goes back to it', async ({ page }) => {
    await openApp(page);
    await changeCurrency(page, 'Japanese Yen');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(/Our Pot · JPY/)).toBeVisible();
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const expense = (amount: number) => ({
        toolName: 'createTransactionChangeRequest',
        input: { type: 'EXPENSE', amount, merchant: 'Konbini', description: 'Snacks', categoryId: String(groceries.id) },
    });
    const requests = await mockAiApi(page, [
        toolCalls(expense(1500.5)),
        toolCalls(expense(1500)),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Konbini snacks' } }),
        text('Added it.'),
    ]);

    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill('Konbini 1500');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByText('Konbini snacks')).toBeVisible();
    await expect(page.getByText('¥1,500', { exact: true })).toBeVisible();

    // Every request carries the pot's currency and the phone's date, the
    // automatic resends after each tool output included.
    const today = await page.evaluate(() => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    });
    expect(requests.length).toBeGreaterThanOrEqual(3);
    for (const body of requests) {
        expect(body).toMatchObject({ potContext: { currency: 'JPY', today } });
    }
    // ¥1,500.5 was refused and the AI was told why; only the whole-yen expense was proposed.
    expect(JSON.stringify(requests[1])).toContain('JPY amounts must be whole numbers');
    expect(await query(page, 'SELECT COUNT(*) AS n FROM change_requests')).toEqual([{ n: 1 }]);

    await page.getByRole('button', { name: 'check Approve' }).click();
    await expect.poll(() => query(page, 'SELECT merchant, amount FROM transactions')).toEqual([{ merchant: 'Konbini', amount: 150000 }]);
    expect(await wrongBalances(page)).toEqual([]);
});

test('the AI gets three tries at a yen amount with decimals, then the app stops asking it and says so', async ({ page }, testInfo) => {
    await openApp(page);
    await changeCurrency(page, 'Japanese Yen');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(/Our Pot · JPY/)).toBeVisible();
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const expense = (amount: number) => toolCalls({
        toolName: 'createTransactionChangeRequest',
        input: { type: 'EXPENSE', amount, merchant: 'Konbini', description: 'Snacks', categoryId: String(groceries.id) },
    });
    const requests = await mockAiApi(page, [
        expense(1500.5),
        expense(1500.5),
        expense(1500.5),
        expense(1500),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Konbini snacks' } }),
        text('Added it.'),
    ]);

    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill('Konbini 1500.5');
    await page.getByRole('button', { name: /Parse/ }).click();
    const gaveUp = page.getByRole('status').filter({ hasText: "Couldn't draft that, try rephrasing" });
    await expect(gaveUp).toHaveCSS('opacity', '1');
    const path = testInfo.outputPath('ai-gave-up.png');
    await page.screenshot({ path });
    await testInfo.attach('the AI gave up', { path, contentType: 'image/png' });

    // Three requests, each refused; nothing was proposed or written.
    expect(requests).toHaveLength(3);
    expect(await query(page, 'SELECT COUNT(*) AS n FROM change_requests')).toEqual([{ n: 0 }]);
    expect(await query(page, 'SELECT COUNT(*) AS n FROM transactions')).toEqual([{ n: 0 }]);

    // Rephrasing starts the count again, and this time the AI gets it right.
    await page.getByPlaceholder(/Paste notes/).fill('Konbini 1500 yen');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByText('Konbini snacks')).toBeVisible();
    await expect(gaveUp).toHaveCount(0);
    expect(requests).toHaveLength(5);
});

test('saving an edit that leaves the amount alone keeps a yen amount stored with a fraction', async ({ page }) => {
    await openApp(page);
    // Typed while the pot was in pounds, then the pot became a yen pot: ¥333.33 and ¥66.67.
    const [account] = await query(page, 'SELECT id FROM accounts');
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const stamp = new Date().toISOString();
    const today = todayOnThePhone();
    await execute(page, `
        UPDATE accounts SET currency = 'JPY';
        INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
            VALUES ('member-haruto', '${account.id}', 'Haruto', 'member', 0, '${stamp}', '${stamp}');
        INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at) VALUES
            ('tx-dinner', '${account.id}', 'member-haruto', '${groceries.id}', 'EXPENSE', 33333, 'Dinner', 'Dinner', '${today}', 'completed', '${stamp}', '${stamp}'),
            ('tx-top-up', '${account.id}', 'member-haruto', NULL, 'DEPOSIT', 6667, 'Top-up', 'Top-up', '${today}', 'completed', '${stamp}', '${stamp}');
    `);
    await page.reload();
    await openApp(page);
    await page.getByRole('link', { name: /Transactions/ }).click();
    const amountOf = async (id: string) => (await query(page, 'SELECT amount FROM transactions WHERE id = ?', [id]))[0].amount;

    // Renaming the expense keeps its amount.
    await page.getByText('Dinner', { exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: '¥333' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Where did you spend?' }).fill('Team dinner');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, `SELECT description, amount FROM transactions WHERE id = 'tx-dinner'`)).toEqual([{ description: 'Team dinner', amount: 33333 }]);

    // A note on the contribution keeps its amount; a new amount is stored in whole yen.
    await page.getByText('Top-up', { exact: true }).click();
    await page.getByRole('button', { name: /More options/ }).click();
    await page.getByRole('textbox', { name: 'Add a note...' }).fill('Monthly top-up');
    await page.getByRole('button', { name: 'Save ¥67' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, `SELECT description, amount FROM transactions WHERE id = 'tx-top-up'`)).toEqual([{ description: 'Monthly top-up', amount: 6667 }]);

    await page.getByText('Top-up', { exact: true }).click();
    await page.getByRole('button', { name: '¥10,000', exact: true }).click();
    await page.getByRole('button', { name: 'Save ¥10,000' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await amountOf('tx-top-up')).toBe(1000000);
    expect(await wrongBalances(page)).toEqual([]);
});

test('totals of a yen pot are the sum of the entries on screen, also with amounts saved with decimals', async ({ page }) => {
    await openApp(page);
    // Typed while the pot was in pounds, then the pot became a yen pot: ¥1,000.40 twice, and ¥200.40 twice.
    const [account] = await query(page, 'SELECT id FROM accounts');
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const stamp = new Date().toISOString();
    const today = todayOnThePhone();
    const entry = (name: string, type: string, amount: number, status = 'completed') => `('tx-${name}', '${account.id}', 'member-haruto',
        ${type === 'EXPENSE' ? `'${groceries.id}'` : 'NULL'}, '${type}', ${amount}, '${name}', '${name}', '${today}', '${status}', '${stamp}', '${stamp}')`;
    await execute(page, `
        UPDATE accounts SET currency = 'JPY';
        INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
            VALUES ('member-haruto', '${account.id}', 'Haruto', 'member', 0, '${stamp}', '${stamp}');
        INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at) VALUES
            ${[
                entry('First top-up', 'DEPOSIT', 100040), entry('Second top-up', 'DEPOSIT', 100040), entry('Third top-up', 'DEPOSIT', 50000),
                entry('Lunch', 'EXPENSE', 20040, 'pending_reimbursement'), entry('Taxi', 'EXPENSE', 20040, 'pending_reimbursement'),
            ].join(', ')};
    `);
    await page.reload();
    await openApp(page);

    // ¥1,000 + ¥1,000 + ¥500 put in, ¥200 + ¥200 spent.
    const main = page.getByRole('main');
    await expect(balanceHeading(page)).toHaveText('¥2,100');
    await expect(main.getByText('Total Funded').locator('..')).toContainText('+¥2,500');
    await expect(main.getByText('Total Spent').locator('..')).toContainText('-¥400');
    await expect(main.getByText('¥2,100 remaining')).toBeVisible();
    await expect(main.getByText('To be paid back ¥400')).toBeVisible();
    await page.getByRole('button', { name: /Current Pot/ }).click();
    await expect(page.getByText('JP¥2,100 · 1 member')).toBeVisible();

    await page.goto('/transactions');
    await expect(main.getByText('+¥1,000')).toHaveCount(2);
    await expect(main.getByText('-¥200')).toHaveCount(2);
    await expect(main.getByText('Funded', { exact: true }).locator('..')).toContainText('+¥2,500');
    await expect(main.getByText('Spent', { exact: true }).locator('..')).toContainText('-¥400');
    await expect(main.getByText('Balance', { exact: true }).locator('..')).toContainText('¥2,100');

    await page.goto('/settings');
    await page.getByRole('button', { name: /Manage Members/ }).click();
    await page.getByText('Haruto', { exact: true }).click();
    await expect(page.getByRole('dialog').getByText('Contributed').locator('..')).toContainText('¥2,500');
    await expect(page.getByRole('button', { name: 'Reimburse ¥400' })).toBeVisible();
});
