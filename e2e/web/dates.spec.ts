/**
 * Every entry is saved with a date. The activity list finds a month's entries
 * by their YYYY-MM-DD date, so an entry saved with the date cleared (the date
 * picker's Clear button) would show in no month.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { execute, openApp, query } from './app';

test.use({ viewport: { width: 360, height: 780 } });

/** A screenshot once animations have finished, attached to the report. */
async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function addMina(page: Page) {
    const [pot] = await query(page, 'SELECT id FROM accounts');
    const stamp = new Date().toISOString();
    await execute(page, `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
        VALUES ('member-mina', '${pot.id}', 'Mina', 'member', 0, '${stamp}', '${stamp}');`);
    await page.reload();
    await openApp(page);
    return String(pot.id);
}

async function typeAmount(page: Page, amount: string) {
    for (const key of amount) await page.getByRole('button', { name: key, exact: true }).click();
    await page.getByRole('button', { name: 'Done' }).click();
}

const dateInput = (page: Page) => page.getByRole('dialog').locator('input[type="date"]');

test('an expense with its date cleared is not saved until a date is picked', async ({ page }, testInfo) => {
    await openApp(page);
    await page.getByRole('button', { name: /Expense/ }).click();
    await typeAmount(page, '12');
    await page.getByRole('textbox', { name: 'Where did you spend?' }).fill('Corner Store');
    await page.getByRole('button', { name: /Category/ }).click();
    await page.getByRole('button', { name: /Groceries/ }).click();
    await page.getByRole('button', { name: /More options/ }).click();

    await dateInput(page).fill('');
    await page.getByRole('button', { name: 'Save Expense' }).click();

    await expect(page.getByText('Please pick a date')).toBeVisible();
    await attachScreenshot(page, testInfo, '360-add-expense-no-date');
    expect(await query(page, 'SELECT id FROM transactions')).toEqual([]);

    await dateInput(page).fill('2025-06-15');
    await page.getByRole('button', { name: 'Save Expense' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, 'SELECT merchant, date FROM transactions')).toEqual([{ merchant: 'Corner Store', date: '2025-06-15' }]);
});

test('a contribution with its date cleared is not saved until a date is picked', async ({ page }) => {
    await openApp(page);
    await addMina(page);
    await page.getByRole('button', { name: /Add Funds/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^\D*0(\.00)?$/ }).click(); // the amount, still 0
    await typeAmount(page, '20');
    await page.getByRole('button', { name: /Contributor/ }).click();
    await page.getByRole('button', { name: /Mina/ }).click();
    await page.getByRole('button', { name: /More options/ }).click();

    await dateInput(page).fill('');

    await expect(page.getByText('Please pick a date')).toBeVisible();
    await page.getByRole('button', { name: /^Add / }).click();
    expect(await query(page, 'SELECT id FROM transactions')).toEqual([]);

    await dateInput(page).fill('2025-06-15');
    await expect(page.getByText('Please pick a date')).toBeHidden();
    await page.getByRole('button', { name: /^Add / }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, 'SELECT member_id, amount, date FROM transactions')).toEqual([{ member_id: 'member-mina', amount: 2000, date: '2025-06-15' }]);
});

test('a contribution saved with a blank date by an older version asks for a date when edited', async ({ page }, testInfo) => {
    await openApp(page);
    const potId = await addMina(page);
    const stamp = new Date().toISOString();
    await execute(page, `INSERT INTO transactions (id, account_id, member_id, type, amount, description, date, status, created_at, updated_at)
        VALUES ('tx-blank', '${potId}', 'member-mina', 'DEPOSIT', 5000, 'Top-up from Mina', '', 'completed', '${stamp}', '${stamp}');`);
    await page.reload();
    await openApp(page);

    await page.getByText('Top-up from Mina').click();

    await expect(page.getByText('Please pick a date')).toBeVisible();
    await attachScreenshot(page, testInfo, '360-edit-contribution-no-date');
    await dateInput(page).fill('2025-06-15');
    await page.getByRole('button', { name: /^Save / }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, `SELECT date, amount FROM transactions WHERE id = 'tx-blank'`)).toEqual([{ date: '2025-06-15', amount: 5000 }]);
});

test('an expense saved with a bad date by an older version asks for a date when edited', async ({ page }, testInfo) => {
    await openApp(page);
    const [pot] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    const stamp = new Date().toISOString();
    await execute(page, `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at)
        VALUES ('tx-bad-date', '${pot.id}', '${kitty.id}', '${groceries.id}', 'EXPENSE', 1200, 'Corner Store', 'Corner Store', '2026-3-02', 'completed', '${stamp}', '${stamp}');`);
    await page.reload();
    await openApp(page);

    await page.getByText('Corner Store').click();

    await expect(page.getByText('Please pick a date')).toBeVisible();
    await attachScreenshot(page, testInfo, '360-edit-expense-bad-date');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    expect(await query(page, `SELECT date FROM transactions WHERE id = 'tx-bad-date'`)).toEqual([{ date: '2026-3-02' }]);

    await dateInput(page).fill('2025-06-15');
    await page.getByRole('button', { name: 'Save Changes' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, `SELECT date, amount FROM transactions WHERE id = 'tx-bad-date'`)).toEqual([{ date: '2025-06-15', amount: 1200 }]);
});
