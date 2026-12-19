/**
 * Smoke test of the real Android app on every pull request.
 *
 * Fresh install, add an expense through the UI, kill and relaunch the app,
 * and check the expense and the balance are still there. Then check that the
 * native backup format (the plugin's JSON export, which the app's backup and
 * restore use) brings back every record, and that Restore in Settings does so
 * a second time on the same phone too. Then approve an AI proposal, with the
 * AI API mocked, and check it is saved once by the native database plugin. Then
 * check that the privacy policy link in Settings leaves the app for the phone's
 * browser.
 */
import { test, expect, type AndroidDevice } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, wrongBalances, snapshotAll, requiredEnv, type Row } from './app';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addExpense, balanceHeading, restoreBackup } from '../ui';
import { mockAiApi, toolCalls, text } from '../web/ai-mock';
import { exportAndReimport, makeBackupFile } from './backup';
import { addHousehold } from './household';
import { findLostData } from '../../lib/data/__tests__/helpers/snapshot';
import { PRIVACY_POLICY_URL } from '../../lib/constants/links';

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

/** Each test starts from a fresh install, so it does not depend on another test. */
async function freshInstall() {
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
}

/** Restore rewrites each pot's balance and updated_at; compare those separately. */
function withoutRewrittenFields(rows: Record<string, Row[]>) {
    return { ...rows, accounts: rows.accounts.map((account) => ({ ...account, balance: undefined, updated_at: undefined })) };
}

/**
 * How many times a link to this site was handed to Android. Capacitor hands over a link to
 * another host as a VIEW intent, which the system logs
 * ("START u0 {act=android.intent.action.VIEW dat=https://host/...}").
 */
async function countViewIntents(url: string) {
    const log = (await device.shell("logcat -d -b system 'ActivityTaskManager:I' '*:S'")).toString();
    return log.split('\n')
        .filter((line) => line.includes('act=android.intent.action.VIEW') && line.includes(`dat=https://${new URL(url).host}`))
        .length;
}

test('an expense added by hand is still there after the app restarts', async () => {
    await freshInstall();
    let page = await launch(device);
    await expect(balanceHeading(page)).toHaveText(/0\.00/);

    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });

    await expect(balanceHeading(page)).toHaveText(/-.*12\.34/);
    await expect(page.getByText('Corner Store')).toBeVisible();
    const stored = await query(page, 'SELECT id, amount, merchant, category_id, member_id, status, date FROM transactions');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ amount: 1234, merchant: 'Corner Store', status: 'completed' });

    await stop(device);
    page = await launch(device);

    await expect(balanceHeading(page)).toHaveText(/-.*12\.34/);
    await expect(page.getByText('Corner Store')).toBeVisible();
    expect(await query(page, 'SELECT id, amount, merchant, category_id, member_id, status, date FROM transactions')).toEqual(stored);
    expect(await wrongBalances(page)).toEqual([]);
});

test('the native backup format brings back every record', async () => {
    await freshInstall();
    let page = await launch(device);
    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    await addExpense(page, { amount: '5', merchant: 'Bakery', category: 'Groceries' });
    await stop(device);
    page = await launch(device);
    const original = await snapshotAll(page);

    const { rows: restored, recalculatedBalances } = await exportAndReimport(page);

    expect(findLostData(withoutRewrittenFields(original), withoutRewrittenFields(restored))).toEqual([]);
    for (const table of Object.keys(original)) {
        expect(restored[table], table).toHaveLength(original[table].length);
    }
    expect(recalculatedBalances).toEqual(original.accounts.map(({ id, balance }) => ({ id, balance })));
});

test('restoring twice on the same phone brings back what each backup holds', async () => {
    await freshInstall();
    let page = await launch(device);
    const backUp = async () => ({ file: await makeBackupFile(page), rows: await snapshotAll(page) });

    await addExpense(page, { amount: '12.34', merchant: 'Corner Store', category: 'Groceries' });
    const firstBackup = await backUp();
    await addExpense(page, { amount: '5', merchant: 'Bakery', category: 'Groceries' });
    await addHousehold(page);
    const secondBackup = await backUp();
    await addExpense(page, { amount: '7', merchant: 'In no backup', category: 'Groceries' });

    for (const [name, backup] of Object.entries({ firstBackup, secondBackup })) {
        await test.step(`restore ${name}`, async () => {
            await stop(device);
            page = await launch(device);
            await restoreBackup(page, backup.file);

            const restored = await snapshotAll(page);
            expect(restored.transactions.map((row) => row.description)).toEqual(backup.rows.transactions.map((row) => row.description));
            expect(withoutRewrittenFields(restored)).toEqual(withoutRewrittenFields(backup.rows));
            expect(await wrongBalances(page)).toEqual([]);
        });
    }

    await stop(device);
    page = await launch(device);
    await expect(balanceHeading(page)).toHaveText(/-.*17\.34/);
    await expect(page.getByText('Bakery')).toBeVisible();
});

test('an AI proposal is saved once when Approve is tapped twice, and Home shows the new balance', async () => {
    await freshInstall();
    const page = await launch(device);
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    await mockAiApi(page, [
        toolCalls({
            toolName: 'createTransactionChangeRequest',
            input: { type: 'EXPENSE', amount: 45.5, merchant: 'Loblaws', description: 'Loblaws', categoryId: groceries.id },
        }),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Groceries' } }),
        text('Added the groceries.'),
    ]);
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill('Groceries 45.50 at Loblaws');
    await page.getByRole('button', { name: /Parse/ }).click();

    await page.getByRole('button', { name: 'check Approve' }).evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
    });

    // Shown again once the proposal is approved and cleared, so after anything the second tap did.
    await expect(page.getByText('Parsed entries will appear here for review')).toBeVisible();
    expect(await query(page, 'SELECT merchant, amount FROM transactions')).toEqual([{ merchant: 'Loblaws', amount: 4550 }]);
    expect(await query(page, 'SELECT status FROM changesets')).toEqual([{ status: 'approved' }]);
    expect(await wrongBalances(page)).toEqual([]);
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(balanceHeading(page)).toHaveText(/-.*45\.50/);
});

test('the privacy policy in Settings opens in the phone\'s browser', async () => {
    await freshInstall();
    const page = await launch(device);
    await page.getByRole('link', { name: /Settings/ }).click();
    const privacyPolicy = page.getByRole('link', { name: /Privacy Policy/ });
    await expect(privacyPolicy).toHaveAttribute('href', PRIVACY_POLICY_URL);

    // Tap the middle of the row with the mouse, clear of the bottom bar. locator.click()
    // would wait for the WebView to finish navigating, which never happens: Capacitor
    // cancels the navigation and hands the address to Android.
    await privacyPolicy.evaluate((link) => link.scrollIntoView({ block: 'center' }));
    await privacyPolicy.click({ trial: true }); // waits until the row is still and nothing covers it
    const row = await privacyPolicy.boundingBox();
    if (!row) throw new Error('the privacy policy row is not on screen');
    const before = await countViewIntents(PRIVACY_POLICY_URL);
    await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);

    await expect.poll(() => countViewIntents(PRIVACY_POLICY_URL), { message: 'no VIEW intent for the privacy policy', timeout: 20_000 })
        .toBeGreaterThan(before);
    // The app itself stays on Settings: the page did not load inside its WebView.
    expect(new URL(page.url()).pathname).toMatch(/^\/settings/);
});
