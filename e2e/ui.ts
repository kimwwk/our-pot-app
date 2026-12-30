/**
 * User actions in the app's screens, shared by the web and Android end-to-end tests.
 */
import { expect, type Page } from '@playwright/test';

interface Expense { amount: string; merchant: string; category: string }

/** Add an expense from the home screen, the way a person does it. */
export async function addExpense(page: Page, expense: Expense) {
    await fillInExpense(page, expense);
    await saveExpense(page);
}

/** Fill in the form for an expense, up to the button that saves it. */
export async function fillInExpense(page: Page, expense: Expense) {
    await page.getByRole('button', { name: /Expense/ }).click();
    for (const key of expense.amount) {
        await page.getByRole('button', { name: key, exact: true }).click();
    }
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('textbox', { name: 'Where did you spend?' }).fill(expense.merchant);
    await page.getByRole('button', { name: /Category/ }).click();
    await page.getByRole('button', { name: new RegExp(expense.category) }).click();
    await expect(page.getByRole('button', { name: new RegExp(`Category.*${expense.category}`) })).toBeVisible();
}

export async function saveExpense(page: Page) {
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
}

/** The balance shown at the top of the home screen. */
export function balanceHeading(page: Page) {
    return page.getByRole('main').getByRole('heading', { level: 1 });
}

/** A backup file: its path, or its content when the app runs on a phone that cannot see this computer's files. */
type BackupFile = string | { name: string; mimeType: string; buffer: Buffer };

/** Open Restore in Settings. */
export async function openRestore(page: Page) {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Restore from Backup/ }).click();
    await expect(page.getByRole('button', { name: /Select Backup File/ })).toBeVisible();
}

/** Open Restore in Settings and pick a file. */
export async function chooseBackupFile(page: Page, file: BackupFile) {
    await openRestore(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Select Backup File/ }).click();
    await (await chooser).setFiles(file);
}

/** Restore a backup in Settings, and wait until the app says it is restored. */
export async function restoreBackup(page: Page, file: BackupFile) {
    await chooseBackupFile(page, file);
    await agreeToRestore(page);
}

/** Agree to restore the file that was picked, and wait until the app says it is restored. */
export async function agreeToRestore(page: Page) {
    await page.getByText('I understand this will replace my current data').click();
    await page.getByRole('button', { name: 'Restore Backup' }).click();
    // The biggest backup in the tests, 20,000 transactions, takes about 15 seconds on the emulator.
    await expect(page.getByText('Database restored successfully!')).toBeVisible({ timeout: 60_000 });
}

/** Undo the last restore in Settings, and wait until the app says it is undone. */
export async function undoLastRestore(page: Page) {
    await openRestore(page);
    await page.getByRole('button', { name: 'Undo Last Restore' }).click();
    await page.getByText('I understand this will replace my current data').click();
    await page.getByRole('button', { name: 'Undo Restore' }).click();
    await expect(page.getByText('The last restore was undone.')).toBeVisible();
}
