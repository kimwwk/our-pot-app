/**
 * Smoke test of the real Android app on every pull request.
 *
 * Fresh install, add an expense through the UI, kill and relaunch the app,
 * and check the expense and the balance are still there. Then check that the
 * native backup format (the plugin's JSON export, which the app's backup and
 * restore use) brings back every record. Then check that the privacy policy
 * link in Settings leaves the app for the phone's browser.
 */
import { test, expect, type AndroidDevice } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, wrongBalances, snapshotAll, requiredEnv, type Row } from './app';
import { addExpense, balanceHeading } from '../ui';
import { exportAndReimport } from './backup';
import { findLostData } from '../../lib/data/__tests__/helpers/snapshot';
import { PRIVACY_POLICY_URL } from '../../lib/constants/links';

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
});

test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach('device', { body: await device.screenshot(), contentType: 'image/png' });
    }
});

test.afterAll(async () => {
    await device?.close();
});

/** Each test starts from a fresh install, so it does not depend on another test. */
async function freshInstall() {
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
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

    // Restore rewrites each pot's balance and updated_at; compare those separately.
    const withoutRewrittenFields = (rows: Record<string, Row[]>) => ({
        ...rows,
        accounts: rows.accounts.map((account) => ({ ...account, balance: undefined, updated_at: undefined })),
    });
    expect(findLostData(withoutRewrittenFields(original), withoutRewrittenFields(restored))).toEqual([]);
    for (const table of Object.keys(original)) {
        expect(restored[table], table).toHaveLength(original[table].length);
    }
    expect(recalculatedBalances).toEqual(original.accounts.map(({ id, balance }) => ({ id, balance })));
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
    await device.shell('logcat -c');
    await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);

    // Capacitor hands a link to another host to Android as a VIEW intent, which
    // the system logs ("START u0 {act=android.intent.action.VIEW dat=https://host/...}").
    const host = new URL(PRIVACY_POLICY_URL).host;
    const viewIntentLogged = async () => (await device.shell('logcat -d')).toString()
        .split('\n')
        .some((line) => line.includes('act=android.intent.action.VIEW') && line.includes(`dat=https://${host}`));
    await expect.poll(viewIntentLogged, { message: 'no VIEW intent for the privacy policy', timeout: 20_000 }).toBe(true);
    // The app itself stays on Settings: the page did not load inside its WebView.
    expect(new URL(page.url()).pathname).toMatch(/^\/settings/);
});
