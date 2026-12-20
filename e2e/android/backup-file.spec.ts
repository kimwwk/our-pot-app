/**
 * The backup file, made and opened the way a person does it, with Android's own screens. Runs on
 * Android 14 and on Android 10, where the app saves the file in another way.
 */
import { test, expect, type AndroidDevice, type Page } from '@playwright/test';
import { androidVersion, closeInBackground, connectDevice, execute, install, uninstall, launch, listAppFiles, snapshotAll, waitForApp, wrongBalances, requiredEnv, type Row } from './app';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addExpense } from '../ui';
import { makeBackupFile } from './backup';
import { addHousehold } from './household';
import { emptyPhone, fillPhone, goBackFrom, openInFileList, tap, tapOnPhone, waitOnPhone } from './phone-screen';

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

const FILE_NAME = /^ourpot-backup-[\d-]+\.db$/;
const CHECK_UPLOAD = /If that is Google Drive or a similar app, open it and check that the file has finished uploading\.$/;
/** Why there is no backup. */
const problem = (page: Page) => page.getByRole('dialog').getByRole('alert');

async function expectNoBackup(page: Page, message: string | RegExp) {
    await expect(problem(page)).toHaveText(message);
    await expect(page.getByText('Last backup:').locator('..')).toContainText('Never');
    await expect(page.getByText(/Backup created/)).toBeHidden();
    await expectNoTemporaryCopy();
}

async function expectNoTemporaryCopy() {
    expect((await listAppFiles(device)).filter((file) => file.endsWith('backup-to-save.db')), 'copies left in the app').toEqual([]);
}

async function readPhoneFile(path: string) {
    return JSON.parse((await device.shell(`cat '/sdcard/${path}'`)).toString());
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
    await expect(page.getByText(/Backup created successfully|Failed to save|not checked|No backup|not a complete/).first()).toHaveText('Backup created successfully');
    if (await hasSaveScreen()) await expect(page.getByText(CHECK_UPLOAD)).toBeVisible();
    await photograph('backup-made.png');
    const name = await page.getByText(FILE_NAME).innerText();
    expect(await readPhoneFile(`${folder}/${name}`)).toEqual(JSON.parse(everything.toString()));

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

test('without a file there is no backup, and the app says why', async () => {
    test.skip(!await hasSaveScreen(), 'Android 11 and newer have no save screen here');
    const page = await freshInstall();

    await test.step('the user closes the save screen', async () => {
        await tapCreateBackup(page);
        await goBackFrom(device, /^save$/i);
        await expectNoBackup(page, 'No backup was made, because you did not save the file.');
        await photograph('save-screen-closed.png');
    });

    await test.step('the phone has no app with a save screen', async () => {
        await device.shell('pm disable-user --user 0 com.android.documentsui');
        try {
            await page.getByRole('button', { name: 'Create Backup' }).click();
            await expectNoBackup(page, 'No backup was made, because this phone has no app to save files with.');
            await photograph('no-app.png');
        } finally {
            await device.shell('pm enable com.android.documentsui');
        }
    });
});

test('when Android closes the app behind the save screen, the app still says how it ended', async () => {
    test.skip(!await hasSaveScreen(), 'Android 11 and newer have no save screen here');
    let page = await freshInstall();
    await addHousehold(page);
    const { buffer: everything } = await makeBackupFile(page);
    await tapCreateBackup(page);
    await waitOnPhone(device, /^save$/i);
    await closeInBackground(device);
    await tapOnPhone(device, /^save$/i);

    page = await waitForApp(device, (restarted) => restarted.getByText('Backup created successfully'));
    await expect(page.getByText(CHECK_UPLOAD)).toBeVisible();
    await photograph('saved-after-restart.png');
    const name = await page.getByText(FILE_NAME).innerText();
    expect(await readPhoneFile(`Download/${name}`)).toEqual(JSON.parse(everything.toString()));
    await expectNoTemporaryCopy();

    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Backup Database/ }).click();
    await expect(page.getByText('Last backup:').locator('..')).toContainText('Today');
});

test('on a full phone the app only calls a file incomplete when it wrote to it', async () => {
    test.skip(!await hasSaveScreen(), 'Android 11 and newer have no save screen here');
    const page = await freshInstall();
    await execute(page, `
        WITH RECURSIVE entry(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM entry WHERE i < 4000)
        INSERT INTO transactions (id, account_id, member_id, type, amount, description, date, status, created_at, updated_at)
        SELECT 'entry-' || i, (SELECT id FROM accounts), (SELECT id FROM members), 'EXPENSE', 100, printf('%.200c', 'x'), '2026-12-01', 'completed', '2026-12-01', '2026-12-01'
        FROM entry;
    `);
    const { buffer: everything } = await makeBackupFile(page);
    expect(everything.length).toBeGreaterThan(1024 * 1024);

    await tapCreateBackup(page);
    const save = await waitOnPhone(device, /^save$/i);
    try {
        await fillPhone(device, 512);
        await tap(device, save);
        await expectNoBackup(page, /^The file "ourpot-backup-[\d-]+\.db" is not a complete backup\. Do not use it\. Try again, or choose another place\.$/);
        await photograph('not-complete.png');

        await fillPhone(device, 0);
        await page.getByRole('button', { name: 'Create Backup' }).click();
        await expectNoBackup(page, 'No backup was made, because the phone is full. Free some space and try again.');
        await photograph('phone-full.png');
    } finally {
        await emptyPhone(device);
    }
});
