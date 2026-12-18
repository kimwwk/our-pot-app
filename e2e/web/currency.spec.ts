/**
 * Pots kept in yen (or any of the other currencies) show and take amounts in
 * that currency's own decimals and symbol, and changing a pot's currency
 * keeps every stored number as it is.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, query, snapshot, wrongBalances, LEDGER_TABLES } from './app';
import { mockAiApi, text, toolCalls } from './ai-mock';
import { addExpense, balanceHeading } from '../ui';

async function changeCurrency(page: Page, name: string) {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Name & Currency/ }).click();
    await page.getByRole('button', { name, exact: true }).click();
}

test('changing a pot to yen keeps every amount as stored and shows it in whole yen', async ({ page }) => {
    await openApp(page);
    await addExpense(page, { amount: '1234', merchant: 'Konbini', category: 'Groceries' });
    await expect(balanceHeading(page)).toHaveText('-$1,234.00');
    const before = await snapshot(page, LEDGER_TABLES);

    await changeCurrency(page, 'Japanese Yen');
    await expect(page.getByText('Amounts keep their numbers: $1,500 becomes ¥1,500. Nothing is converted.')).toBeVisible();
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
