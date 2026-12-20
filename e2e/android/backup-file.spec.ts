/**
 * The backup file, made and opened the way a person does it, with Android's own screens. Runs on
 * Android 14 and on Android 10, where the app saves the file in another way.
 */
import { test, expect, type AndroidDevice, type Page } from '@playwright/test';
import { androidVersion, connectDevice, install, uninstall, launch, listAppFiles, snapshotAll, wrongBalances, requiredEnv, type Row } from './app';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addExpense } from '../ui';
import { makeBackupFile } from './backup';
import { addHousehold } from './household';
import { goBackFrom, openInFileList, tapOnPhone, waitOnPhone } from './phone-screen';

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
    await new Promise((resolve) => setTimeout(resolve, 500)); // the screen is still moving
    await test.info().attach(name, { body: await device.screenshot(), contentType: 'image/png' });
}

/** Restore rewrites each pot's balance and updated_at; wrongBalances() checks the balances. */
function withoutRewrittenFields(rows: Record<string, Row[]>) {
    return { ...rows, accounts: rows.accounts.map((account) => ({ ...account, balance: undefined, updated_at: undefined })) };
}

/** Android 10 and older: the app may not write to Documents, so the user picks a place on Android's save screen. */
const hasSaveScreen = async () => await androidVersion(device) < 30;

async function tapCreateBackup(page: Page) {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Backup Database/ }).click();
    await page.getByRole('button', { name: 'Create Backup' }).click();
}

/** In the file picker, go to one of the places in its side menu. */
async function openPlace(place: string | RegExp) {
    await tapOnPhone(device, 'Show roots');
    await openInFileList(device, place);
}

test('a backup made in Settings holds every record, and Restore opens it after a reinstall', async () => {
    let page = await freshInstall();
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addHousehold(page);
    const original = await snapshotAll(page);
    const { buffer: everything } = await makeBackupFile(page);

    const folder = await test.step('make the backup', async () => {
        await tapCreateBackup(page);
        if (!await hasSaveScreen()) return 'Documents';
        await waitOnPhone(device, /^save$/i); // the screen opens on Downloads
        await photograph('save-screen.png');
        await tapOnPhone(device, /^save$/i);
        return 'Download';
    });
    await expect(page.getByText(/Backup created successfully|Failed|not saved/).first()).toHaveText('Backup created successfully');
    await photograph('backup-made.png');
    const name = await page.getByText(/^ourpot-backup-[\d-]+\.db$/).innerText();
    const file = await device.shell(`cat /sdcard/${folder}/${name}`);
    expect(JSON.parse(file.toString())).toEqual(JSON.parse(everything.toString()));

    page = await freshInstall();
    await test.step('pick the file in the phone\'s file picker', async () => {
        await page.getByRole('link', { name: /Settings/ }).click();
        await page.getByRole('button', { name: /Restore from Backup/ }).click();
        await page.getByRole('button', { name: /Select Backup File/ }).click();
        if (folder === 'Download') {
            await openPlace('Downloads');
        } else {
            await openPlace(/^Android SDK built for/);
            await openInFileList(device, folder);
        }
        await photograph('file-picker.png');
        await openInFileList(device, name);
    });
    await page.getByText('I understand this will replace my current data').click();
    await photograph('restore-confirm.png');
    await page.getByRole('button', { name: 'Restore Backup' }).click();
    await expect(page.getByText('Database restored successfully!')).toBeVisible();
    expect(withoutRewrittenFields(await snapshotAll(page))).toEqual(withoutRewrittenFields(original));
    expect(await wrongBalances(page)).toEqual([]);
});

test('closing the save screen makes no backup, and the app says so', async () => {
    test.skip(!await hasSaveScreen(), 'Android 11 and newer have no save screen here');
    const page = await freshInstall();
    await tapCreateBackup(page);
    await Promise.all([ // the message is only there for a few seconds
        expect(page.getByText('No backup was made, because you did not save the file.')).toBeVisible({ timeout: 60_000 }),
        goBackFrom(device, /^save$/i),
    ]);
    await photograph('save-screen-closed.png');
    await expect(page.getByText('Last backup:').locator('..')).toContainText('Never');
    await expect(page.getByText(/Backup created/)).toBeHidden();
    expect((await listAppFiles(device)).filter((file) => file.endsWith('backup-to-save.db')), 'copies left in the app').toEqual([]);
});
