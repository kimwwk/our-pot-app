/**
 * Pots kept in yen (or any of the other currencies) show and take amounts in
 * that currency's own decimals and symbol, and changing a pot's currency
 * keeps every stored number as it is.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, query, snapshot, wrongBalances, LEDGER_TABLES } from './app';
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
