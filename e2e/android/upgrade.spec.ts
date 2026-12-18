/**
 * Upgrade check, run before each beta.
 *
 * Installs the baseline build (the live version, v2.1.1 by default), fills it
 * with real-looking household data, installs the candidate build over it the
 * way a Play Store update does, and checks that every record survived.
 */
import fs from 'fs';
import path from 'path';
import { test, expect, type AndroidDevice } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, execute, snapshotAll, wrongBalances, requiredEnv, APP_ID } from './app';
import { addExpense } from '../ui';
import { findLostData } from '../../lib/data/__tests__/helpers/snapshot';

const FIXTURE_DATA = path.join(__dirname, '../../lib/data/__tests__/fixtures/v2.1.1/data.sql');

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

function withoutComments(sql: string) {
    return sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
}

async function installedVersion() {
    const info = (await device.shell(`dumpsys package ${APP_ID}`)).toString();
    return info.match(/versionName=(\S+)/)?.[1] ?? 'unknown';
}

test('every record made with the baseline build survives installing the candidate over it', async ({}, testInfo) => {
    await uninstall(device);
    await install(device, requiredEnv('BASELINE_APK'));
    const baselineVersion = await installedVersion();
    let page = await launch(device);

    // Data typed in by hand, plus a household's worth written the way the app writes it.
    await addExpense(page, { amount: '42.5', merchant: 'Farmers Market', category: 'Groceries' });
    await execute(page, withoutComments(fs.readFileSync(FIXTURE_DATA, 'utf8')));
    await stop(device);
    page = await launch(device);
    const before = await snapshotAll(page);
    expect(before.transactions.length).toBeGreaterThan(10);
    await stop(device);

    await install(device, requiredEnv('CANDIDATE_APK'));
    const candidateVersion = await installedVersion();
    page = await launch(device);
    const after = await snapshotAll(page);

    await testInfo.attach('versions', { body: `baseline ${baselineVersion} -> candidate ${candidateVersion}`, contentType: 'text/plain' });
    await testInfo.attach('before-upgrade.json', { body: JSON.stringify(before, null, 2), contentType: 'application/json' });
    await testInfo.attach('after-upgrade.json', { body: JSON.stringify(after, null, 2), contentType: 'application/json' });

    expect(findLostData(before, after)).toEqual([]);
    for (const table of Object.keys(before)) {
        if (table === 'schema_migrations') continue;
        expect(after[table], table).toHaveLength(before[table].length);
    }
    expect(await wrongBalances(page)).toEqual([]);
    await expect(page.getByText('Farmers Market')).toBeVisible();
});
