/**
 * Backup and restore keep every record, a bad file never replaces the data, and the last
 * restore can be undone.
 *
 * Runs the real Settings screens: Backup downloads the file, Restore picks it.
 */
import fs from 'fs';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { openApp, execute, query, snapshot, allTables, wrongBalances } from './app';
import { addExpense, balanceHeading, chooseBackupFile, openRestore, restoreBackup, undoLastRestore } from '../ui';

async function createBackup(page: Page, testInfo: TestInfo): Promise<string> {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Backup Database/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Create Backup' }).click();
    const file = testInfo.outputPath((await download).suggestedFilename());
    await (await download).saveAs(file);
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('link', { name: /Home/ }).click();
    return file;
}

async function everything(page: Page) {
    return snapshot(page, await allTables(page));
}

test('restoring a backup brings back every record exactly as it was', async ({ page }, testInfo) => {
    await openApp(page);
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addExpense(page, { amount: '5', merchant: 'Bakery', category: 'Dining Out' });
    await execute(page, `UPDATE categories SET icon = 'lucide:utensils' WHERE name = 'Dining Out'; UPDATE accounts SET emoji = 'lucide:heart';`);
    const atBackup = await everything(page);
    const file = await createBackup(page, testInfo);

    await addExpense(page, { amount: '7', merchant: 'After the backup', category: 'Transport' });
    await restoreBackup(page, file);

    expect(await everything(page)).toEqual(atBackup);
    expect(await query(page, `SELECT COUNT(*) AS n FROM transactions WHERE merchant = 'After the backup'`)).toEqual([{ n: 0 }]);
    expect(await wrongBalances(page)).toEqual([]);
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText(/-.*17\.34/);
});

test('a backup from another phone shows its pot at once, and undo brings back the pot that was here', async ({ page, browser }, testInfo) => {
    const otherPhone = await (await browser.newContext()).newPage();
    await openApp(otherPhone);
    await addExpense(otherPhone, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addExpense(otherPhone, { amount: '99', merchant: 'Removed later', category: 'Groceries' });
    await execute(otherPhone, `
        UPDATE accounts SET name = 'The Household';
        UPDATE transactions SET deleted_at = '2026-12-01' WHERE merchant = 'Removed later';
    `);
    const file = await createBackup(otherPhone, testInfo);
    const onOtherPhone = await everything(otherPhone);

    await openApp(page);
    await addExpense(page, { amount: '5', merchant: 'Bakery', category: 'Dining Out' });
    const onThisPhone = await everything(page);
    await openRestore(page);
    await expect(page.getByRole('button', { name: 'Undo Last Restore' }), 'nothing was restored yet').toBeHidden();
    await page.getByRole('button', { name: 'Close' }).click();

    await chooseBackupFile(page, file);
    await expect(page.getByText(/^Transactions:/).locator('..'), 'the removed transaction is not counted').toHaveText('Transactions:1');
    await page.getByRole('button', { name: 'Close' }).click();
    await restoreBackup(page, file);

    await page.getByRole('link', { name: /Home/ }).click();
    await expect(page.getByText('The Household').first()).toBeVisible();
    await expect(balanceHeading(page)).toHaveText(/-.*12\.34/);
    await expect(page.getByText('Corner Store')).toBeVisible();
    expect({ ...(await everything(page)), schema_migrations: [] }).toEqual({ ...onOtherPhone, schema_migrations: [] });

    await addExpense(page, { amount: '7', merchant: 'After the restore', category: 'Transport' });
    await undoLastRestore(page);

    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText(/-.*5\.00/);
    await expect(page.getByText('Bakery')).toBeVisible();
    await expect(page.getByText('The Household')).toHaveCount(0);
    expect(await everything(page)).toEqual(onThisPhone);
});

interface Backup {
    export: { tables: { name: string; schema: { column: string }[]; values: unknown[][] }[] };
}

/** A copy of a backup with one of its tables changed. */
function withTable(backup: string, name: string, change: (table: Backup['export']['tables'][number]) => void): string {
    const json: Backup = JSON.parse(backup);
    change(json.export.tables.find((table) => table.name === name)!);
    return JSON.stringify(json);
}

/** Files that are not a good backup, made from a real backup, and what the app must say about each. */
const BAD_FILES: { name: string; content: (backup: string) => string; message: string }[] = [
    { name: 'notes.db', content: () => 'not a backup at all', message: 'This file is not an Our Pot backup.' },
    {
        name: 'other-app.db',
        content: () => JSON.stringify({ export: { database: 'x', tables: [{ name: 'notes', values: [] }] } }),
        message: 'This file is not an Our Pot backup.',
    },
    {
        name: 'cut-short.db',
        content: (backup) => backup.slice(0, Math.floor(backup.length / 2)),
        message: 'This backup file is damaged or was cut short.',
    },
    {
        name: 'from-a-newer-version.db',
        content: (backup) => withTable(backup, 'schema_migrations', (table) => table.values.push([99, '2030-01-01', 'Later'])),
        message: 'This backup was made by a newer version of Our Pot, so update the app first.',
    },
    {
        name: 'no-amount-column.db',
        content: (backup) => withTable(backup, 'transactions', (table) => {
            const amount = table.schema.findIndex(({ column }) => column === 'amount');
            table.schema.splice(amount, 1);
            table.values.forEach((row) => row.splice(amount, 1));
        }),
        message: 'This backup is incomplete: some of the data Our Pot needs is missing.',
    },
];

for (const bad of BAD_FILES) {
    test(`${bad.name} is not a good backup, so it is refused and the data is untouched`, async ({ page }, testInfo) => {
        await openApp(page);
        await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
        const backup = fs.readFileSync(await createBackup(page, testInfo), 'utf8');
        const before = await everything(page);
        const file = testInfo.outputPath(bad.name);
        fs.writeFileSync(file, bad.content(backup));

        await chooseBackupFile(page, file);

        // A fresh page per file and the message this file must give, so the check
        // cannot pass on a message left over from another file.
        await expect(page.getByText(bad.message)).toBeVisible();
        await expect(page.getByText('Your data was not changed.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Restore Backup' })).toBeHidden();
        expect(await everything(page)).toEqual(before);
    });
}
