/**
 * Adding an expense by hand stores it and the balance is right.
 */
import { test, expect } from '@playwright/test';
import { openApp, query, wrongBalances } from './app';
import { addExpense, balanceHeading } from '../ui';

test('an expense added by hand is stored with what was entered and lowers the balance', async ({ page }) => {
    await openApp(page);
    await expect(balanceHeading(page)).toHaveText(/0\.00/);

    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });

    await expect(balanceHeading(page)).toHaveText(/-.*12\.34/);
    await expect(page.getByText('Corner Store')).toBeVisible();
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const stored = await query(page, 'SELECT type, amount, merchant, description, category_id, member_id, status, deleted_at FROM transactions');
    expect(stored).toEqual([{
        type: 'EXPENSE', amount: 1234, merchant: 'Corner Store', description: 'Corner Store',
        category_id: groceries.id, member_id: kitty.id, status: 'completed', deleted_at: null,
    }]);
    expect(await query(page, 'SELECT balance FROM accounts')).toEqual([{ balance: -1234 }]);
    expect(await wrongBalances(page)).toEqual([]);
});

test('several expenses add up exactly, with no rounding drift', async ({ page }) => {
    await openApp(page);

    await addExpense(page, { amount: '19.99', merchant: 'Pharmacy', category: 'Groceries' });
    await addExpense(page, { amount: '0.1', merchant: 'Parking', category: 'Transport' });
    await addExpense(page, { amount: '0.2', merchant: 'Parking', category: 'Transport' });

    expect(await query(page, 'SELECT amount FROM transactions ORDER BY amount')).toEqual([{ amount: 10 }, { amount: 20 }, { amount: 1999 }]);
    expect(await query(page, 'SELECT balance FROM accounts')).toEqual([{ balance: -2029 }]);
    await expect(balanceHeading(page)).toHaveText(/-.*20\.29/);
});
