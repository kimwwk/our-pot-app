/**
 * Upgrade check, run before each beta and before each production release.
 *
 * Installs the baseline build (the version on the owner's phone), fills it
 * with real-looking household data, installs the candidate build over it the
 * way a Play Store update does, and checks that every record survived the
 * candidate's migrations and that the upgraded schema matches a fresh install.
 * Then does the same for a phone where Android put back its own backup of the baseline.
 * A crash of the candidate fails the check. A crash of the baseline is only attached to the report.
 */
import fs from 'fs';
import path from 'path';
import { test, expect, type AndroidDevice, type Page, type TestInfo } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, readSchema, snapshotAll, wrongBalances, requiredEnv, APP_ID, type Row } from './app';
import { keepWholeLog, failOnCrashAndSaveDiagnostics, findCrash, forgetCrashes } from './diagnostics';
import { addHousehold } from './household';
import { backUpWithAndroid, deleteAndroidBackup } from './android-backup';
import { addExpense } from '../ui';
import { findLostData } from '../../lib/data/__tests__/helpers/snapshot';

const CANDIDATE_MIGRATIONS = path.join(__dirname, '../../lib/data/migrations/migrate.ts');

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
});

test.afterEach(async ({}, testInfo) => {
    await failOnCrashAndSaveDiagnostics(testInfo);
});

test.afterAll(async () => {
    await device?.close();
});

/** The newest migration in the candidate's code; the upgraded app must have run it. */
function candidateLatestMigration(): number {
    const versions = [...fs.readFileSync(CANDIDATE_MIGRATIONS, 'utf8').matchAll(/version:\s*(\d+)/g)].map((m) => Number(m[1]));
    if (versions.length === 0) throw new Error(`No migrations found in ${CANDIDATE_MIGRATIONS}`);
    return Math.max(...versions);
}

async function appliedMigration(page: Page): Promise<number> {
    const [row] = await query(page, 'SELECT MAX(version) AS version FROM schema_migrations');
    return Number(row?.version);
}

/** Every record is still there and unchanged, and there are no extra ones. */
function expectSameRecords(before: Record<string, Row[]>, after: Record<string, Row[]>) {
    expect(findLostData(before, after)).toEqual([]);
    for (const table of Object.keys(before)) {
        if (table === 'schema_migrations') continue;
        expect(after[table], table).toHaveLength(before[table].length);
    }
}

async function installedVersion() {
    const info = (await device.shell(`dumpsys package ${APP_ID}`)).toString();
    return info.match(/versionName=(\S+)/)?.[1] ?? 'unknown';
}

/**
 * A step in which only the baseline runs. The candidate cannot fix a crash of the baseline, so that is
 * attached to the report and does not fail the test. A crash from before the step still does.
 */
async function baselineStep(testInfo: TestInfo, name: string, task: () => Promise<void>) {
    await test.step(name, async () => {
        const earlierCrash = await findCrash();
        if (earlierCrash) throw earlierCrash;
        await task();
        const crash = await findCrash();
        if (!crash) return;
        await testInfo.attach(`the baseline crashed: ${name}`, { body: crash.message, contentType: 'text/plain' });
        await forgetCrashes();
    });
}

test('every record made with the baseline build survives installing the candidate over it', async ({}, testInfo) => {
    let page: Page;
    let before: Record<string, Row[]> = {};
    let after: Record<string, Row[]> = {};
    let upgradedSchema: string[] = [];

    await baselineStep(testInfo, 'fill the baseline build with data', async () => {
        await uninstall(device);
        await install(device, requiredEnv('BASELINE_APK'));
        page = await launch(device);
        // Data typed in by hand, plus a household's worth written the way the app writes it.
        await addExpense(page, { amount: '42.5', merchant: 'Farmers Market', category: 'Groceries' });
        await addHousehold(page);
        await stop(device);
        page = await launch(device);
        before = await snapshotAll(page);
        expect(before.transactions.length).toBeGreaterThan(10);
        await testInfo.attach('baseline version', { body: await installedVersion(), contentType: 'text/plain' });
        await stop(device);
    });

    await test.step('install the candidate over it and let it start', async () => {
        await install(device, requiredEnv('CANDIDATE_APK'));
        page = await launch(device);
        // Read nothing until the candidate's migrations have run, so a migration
        // that never ran, or one still running, cannot slip past the comparison.
        await expect.poll(() => appliedMigration(page), { message: 'the candidate did not run its newest migration' })
            .toBe(candidateLatestMigration());
        await expect(page.getByText('Farmers Market')).toBeVisible();
        after = await snapshotAll(page);
        upgradedSchema = await readSchema(page);
        await testInfo.attach('candidate version', { body: await installedVersion(), contentType: 'text/plain' });
        await testInfo.attach('before-upgrade.json', { body: JSON.stringify(before, null, 2), contentType: 'application/json' });
        await testInfo.attach('after-upgrade.json', { body: JSON.stringify(after, null, 2), contentType: 'application/json' });
    });

    await test.step('every record is still there and unchanged', async () => {
        expectSameRecords(before, after);
        expect(await wrongBalances(page)).toEqual([]);
    });

    // A migration edited after it shipped leaves upgraded phones with a different
    // schema from fresh installs; the row comparison alone would not notice.
    await test.step('the upgraded schema matches a fresh install of the candidate', async () => {
        await stop(device);
        await uninstall(device);
        await install(device, requiredEnv('CANDIDATE_APK'));
        page = await launch(device);
        const freshSchema = await readSchema(page);
        await testInfo.attach('schema-upgraded.json', { body: JSON.stringify(upgradedSchema, null, 2), contentType: 'application/json' });
        await testInfo.attach('schema-fresh-install.json', { body: JSON.stringify(freshSchema, null, 2), contentType: 'application/json' });
        expect(upgradedSchema).toEqual(freshSchema);
        // The next test starts with the baseline: a crash of the candidate then would be taken for the baseline's.
        await uninstall(device);
    });
});

test("every record is there after Android put back the baseline's backup", async ({}, testInfo) => {
    test.setTimeout(10 * 60_000);
    let page: Page;
    let original: Record<string, Row[]> = {};
    const expectEveryRecord = async () => {
        expectSameRecords(original, await snapshotAll(page));
        expect(await wrongBalances(page)).toEqual([]);
        await expect(page.getByText('Farmers Market')).toBeVisible();
    };

    await baselineStep(testInfo, 'fill the baseline build with data and let Android back it up', async () => {
        await uninstall(device);
        await install(device, requiredEnv('BASELINE_APK'));
        page = await launch(device);
        await addExpense(page, { amount: '42.5', merchant: 'Farmers Market', category: 'Groceries' });
        await addHousehold(page);
        original = await snapshotAll(page);
        expect(original.transactions.length).toBeGreaterThan(10);
        await backUpWithAndroid(device, 'cloud backup');
    });

    // Versions up to 2.1.2-beta.6 do not open here, so this only records what happens.
    await baselineStep(testInfo, 'install the baseline again', async () => {
        await uninstall(device);
        await install(device, requiredEnv('BASELINE_APK'));
        const outcome = await launch(device).then(() => 'it opens', (error: Error) => error.message);
        await testInfo.attach('baseline after Android put back its backup', { body: outcome, contentType: 'text/plain' });
        await testInfo.attach('baseline-after-backup.png', { body: await device.screenshot(), contentType: 'image/png' });
        await stop(device);
    });

    await test.step('update that phone to the candidate', async () => {
        await install(device, requiredEnv('CANDIDATE_APK'));
        page = await launch(device);
        await expectEveryRecord();
    });

    await test.step('install the candidate on a new phone', async () => {
        await uninstall(device);
        await install(device, requiredEnv('CANDIDATE_APK'));
        page = await launch(device);
        await expectEveryRecord();
    });

    await deleteAndroidBackup(device);
});
