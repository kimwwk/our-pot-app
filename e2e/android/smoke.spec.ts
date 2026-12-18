/**
 * Smoke test of the real Android app on every pull request.
 *
 * Fresh install, add an expense through the UI, kill and relaunch the app,
 * and check the expense and the balance are still there. Then check that the
 * native backup format (the plugin's JSON export, which the app's backup and
 * restore use) brings back every record.
 */
import { test, expect, type AndroidDevice } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, wrongBalances, snapshotAll, requiredEnv, type Row } from './app';
import { addExpense, balanceHeading } from '../ui';
import { exportAndReimport } from './backup';
import { findLostData } from '../../lib/data/__tests__/helpers/snapshot';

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
