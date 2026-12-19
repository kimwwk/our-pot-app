/**
 * Backup and restore keep every record, and a bad file never replaces the data.
 *
 * Runs the real Settings screens: Backup downloads the file, Restore picks it.
 */
import fs from 'fs';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { openApp, query, execute, snapshot, allTables, wrongBalances, type Row } from './app';
import { addExpense, balanceHeading } from '../ui';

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

async function chooseBackupFile(page: Page, file: string) {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Restore from Backup/ }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Select Backup File/ }).click();
    await (await chooser).setFiles(file);
}

async function restore(page: Page, file: string) {
    await chooseBackupFile(page, file);
    await page.getByText('I understand this will replace my current data').click();
    await page.getByRole('button', { name: 'Restore Backup' }).click();
    await expect(page.getByText('Database restored successfully!')).toBeVisible();
}

async function everything(page: Page) {
    return snapshot(page, await allTables(page));
}

/**
 * Rows that are missing or different. accounts.updated_at is left out: restore
 * recalculates each balance, which stamps the account as updated.
 */
function differences(expected: Record<string, Row[]>, actual: Record<string, Row[]>): string[] {
    const problems: string[] = [];
    for (const [table, rows] of Object.entries(expected)) {
        const strip = (row: Row) => (table === 'accounts' ? { ...row, updated_at: undefined } : row);
        const got = (actual[table] ?? []).map(strip);
        if (got.length !== rows.length) problems.push(`${table}: ${rows.length} rows expected, ${got.length} found`);
        rows.map(strip).forEach((row, i) => {
            if (JSON.stringify(row) !== JSON.stringify(got[i])) problems.push(`${table} row ${i}: expected ${JSON.stringify(row)}, found ${JSON.stringify(got[i])}`);
        });
    }
    return problems;
}

test('restoring a backup brings back every record exactly as it was', async ({ page }, testInfo) => {
    await openApp(page);
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addExpense(page, { amount: '5', merchant: 'Bakery', category: 'Dining Out' });
    await execute(page, `UPDATE categories SET icon = 'lucide:utensils' WHERE name = 'Dining Out'; UPDATE accounts SET emoji = 'lucide:heart';`);
    const atBackup = await everything(page);
    const file = await createBackup(page, testInfo);

    await addExpense(page, { amount: '7', merchant: 'After the backup', category: 'Transport' });
    await restore(page, file);

    expect(differences(atBackup, await everything(page))).toEqual([]);
    expect(await query(page, `SELECT COUNT(*) AS n FROM transactions WHERE merchant = 'After the backup'`)).toEqual([{ n: 0 }]);
    expect(await wrongBalances(page)).toEqual([]);
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText(/-.*17\.34/);
});

/** Files that are not a good backup, made from a real backup, and the error each one must show. */
const BAD_FILES: { name: string; content: (backup: string) => string; error: RegExp }[] = [
    { name: 'notes.db', content: () => 'not a backup at all', error: /Invalid backup file: .*JSON/ },
    {
        name: 'other-app.db',
        content: () => JSON.stringify({ export: { database: 'x', tables: [{ name: 'notes', values: [] }] } }),
        error: /Invalid backup file.*Missing required table: accounts/,
    },
    { name: 'cut-short.db', content: (backup) => backup.slice(0, Math.floor(backup.length / 2)), error: /Invalid backup file: .*JSON/ },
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

        // A fresh page per file and the error this file must give, so the check
        // cannot pass on a message left over from another file.
        await expect(page.getByText(bad.error).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Restore Backup' })).toBeHidden();
        expect(await everything(page)).toEqual(before);
    });
}

test('a backup whose tables lack columns the app needs is refused and the data is untouched', async ({ page }, testInfo) => {
    // KNOWN GAP: the importer only checks table names, so this backup is
    // accepted and replaces the data. When that is fixed, remove test.fail().
    test.fail();
    await openApp(page);
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    const backup = JSON.parse(fs.readFileSync(await createBackup(page, testInfo), 'utf8'));
    for (const table of backup.export.tables) {
        if (table.name !== 'transactions') continue;
        const amount = table.schema.findIndex((column: { column: string }) => column.column === 'amount');
        table.schema.splice(amount, 1);
        table.values = table.values.map((row: unknown[]) => row.filter((_, i) => i !== amount));
    }
    const file = testInfo.outputPath('no-amount-column.db');
    fs.writeFileSync(file, JSON.stringify(backup));
    const before = await everything(page);

    await chooseBackupFile(page, file);
    await expect(page.getByText(/Invalid backup file|I understand this will replace/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restore Backup' }), 'the backup was offered for restore').toBeHidden();
    expect(await everything(page)).toEqual(before);
});
