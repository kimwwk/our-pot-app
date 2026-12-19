/**
 * The backup file itself: Settings makes it, it holds every record, and Restore in Settings
 * brings every record back after the app was uninstalled, picked in Android's own file picker.
 */
import { test, expect, type AndroidDevice, type Page } from '@playwright/test';
import { connectDevice, install, uninstall, launch, snapshotAll, wrongBalances, requiredEnv, type Row } from './app';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addExpense } from '../ui';
import { makeBackupFile } from './backup';
import { addHousehold } from './household';
import { tapOnPhone } from './phone-screen';

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
});

test.afterEach(async ({}, testInfo) => {
    await saveDiagnosticsOnFailure(testInfo);
});

test.afterAll(async () => {
    await device?.close();
});

async function freshInstall(): Promise<Page> {
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    return launch(device);
}

async function photograph(name: string) {
    await test.info().attach(name, { body: await device.screenshot(), contentType: 'image/png' });
}

/** Restore rewrites each pot's balance and updated_at; wrongBalances() checks the balances. */
function withoutRewrittenFields(rows: Record<string, Row[]>) {
    return { ...rows, accounts: rows.accounts.map((account) => ({ ...account, balance: undefined, updated_at: undefined })) };
}

test('Create Backup in Settings saves a file that holds every record', async () => {
    const page = await freshInstall();
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addHousehold(page);
    const { buffer: everything } = await makeBackupFile(page);

    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Backup Database/ }).click();
    await page.getByRole('button', { name: 'Create Backup' }).click();
    const result = page.getByText(/Backup created successfully|Failed/).first();
    await expect(result).toBeVisible();
    await photograph('backup-result.png');
    await expect(result).toHaveText('Backup created successfully');

    const name = await page.getByText(/^ourpot-backup-[\d-]+\.db$/).innerText();
    const file = await device.shell(`cat /sdcard/Documents/${name}`);
    expect(JSON.parse(file.toString())).toEqual(JSON.parse(everything.toString()));
});

test('Restore in Settings opens a backup picked in the phone\'s own file picker', async () => {
    let page = await freshInstall();
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addHousehold(page);
    const original = await snapshotAll(page);
    const { buffer } = await makeBackupFile(page);
    await device.push(buffer, '/sdcard/Download/ourpot-backup-test.db');

    page = await freshInstall();
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Restore from Backup/ }).click();
    await page.getByRole('button', { name: /Select Backup File/ }).click();
    await photograph('file-picker.png');
    await tapOnPhone(device, 'Show roots');
    await photograph('file-picker-places.png');
    await tapOnPhone(device, 'Downloads');
    await photograph('file-picker-downloads.png');
    await tapOnPhone(device, 'ourpot-backup-test.db');

    await page.getByText('I understand this will replace my current data').click();
    await photograph('restore-confirm.png');
    await page.getByRole('button', { name: 'Restore Backup' }).click();
    await expect(page.getByText('Database restored successfully!')).toBeVisible();
    expect(withoutRewrittenFields(await snapshotAll(page))).toEqual(withoutRewrittenFields(original));
    expect(await wrongBalances(page)).toEqual([]);
});
