/**
 * Drive the installed Our Pot app on an Android emulator.
 *
 * Playwright attaches to the app's WebView (debug builds allow WebView
 * debugging), so the UI is driven with normal Playwright locators, and the
 * database is read through the app's own native SQLite plugin.
 */
import fs from 'fs';
import { _android, expect, type AndroidDevice, type Locator, type Page } from '@playwright/test';
import { balanceHeading } from '../ui';

/** CI builds use the dev application id (see build-debug-apk.sh). */
export const APP_ID = process.env.APP_ID ?? 'com.ourpot.app.dev';
/** The activity class keeps the source package name whatever the application id is. */
const MAIN_ACTIVITY = 'com.ourpot.app.MainActivity';
const DATABASE = 'ourpot_db';

export type Row = Record<string, unknown>;

export async function connectDevice(): Promise<AndroidDevice> {
    const [device] = await _android.devices({ omitDriverInstall: true });
    if (!device) throw new Error('No Android device found. Is the emulator running?');
    device.setDefaultTimeout(60_000);
    return device;
}

/** The emulator's Android version as an API level: 29 is Android 10, 34 is Android 14. */
export async function androidVersion(device: AndroidDevice): Promise<number> {
    return Number((await device.shell('getprop ro.build.version.sdk')).toString());
}

/**
 * Install over whatever is there, keeping the app's data, like a Play Store update,
 * and wait until Android has finished with the installation.
 *
 * Android tells its own services about the new app after the install command returns, on
 * a busy emulator up to 25 seconds after. One of them then refreshes the app's resource
 * paths, and Android rebuilds the app's screen if it is already open. The page a test is
 * using closes with the old screen, and Playwright hangs if it was just attaching to it.
 */
export async function install(device: AndroidDevice, apkPath: string) {
    // -r replace and keep data, -t allow test builds, -d allow a lower versionCode,
    // -S read the APK from stdin (Playwright appends its size).
    await device.installApk(fs.readFileSync(apkPath), { args: ['-r', '-t', '-d', '-S'] });
    // Only Android 14 and newer can also wait for the apps and services that were told.
    const wait = await androidVersion(device) >= 34 ? 'wait-for-broadcast-barrier --flush-broadcast-loopers --flush-application-threads' : 'wait-for-broadcast-idle';
    const output = (await device.shell(`am ${wait}`)).toString();
    if (!/barrier passed|queues are idle/.test(output)) throw new Error(`Could not wait for Android to finish the installation:\n${output}`);
}

/**
 * Uninstall, and wait until Android has finished with the app that was running.
 *
 * One second after Android removes a running app's screen, it kills what still runs under that
 * app's name. A new install that has just started is killed too, and starting it never returns.
 */
export async function uninstall(device: AndroidDevice) {
    await device.shell(`pm uninstall ${APP_ID}`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
}

/**
 * Start the app and wait until it has finished starting: the home screen's
 * balance only renders after the database is open, migrated and seeded.
 * Pass `shown` to wait for something else the app shows when it has started.
 *
 * Returns the page that shows it, looked up afresh on every try:
 * if Android rebuilds the app's screen while it starts, the first page is not
 * the live one.
 */
export async function launch(device: AndroidDevice, shown: (page: Page) => Locator = balanceHeading): Promise<Page> {
    // Every caller has stopped or reinstalled the app, so a WebView still listed
    // is from the old process: wait until it is gone so it can't be picked below.
    await expect.poll(() => appWebViews(device).length, { message: 'the app from before is still running', timeout: 30_000 }).toBe(0);
    const output = (await device.shell(`am start -W -n ${APP_ID}/${MAIN_ACTIVITY}`)).toString();
    if (/Error|Exception/.test(output)) throw new Error(`The app did not start:\n${output}`);
    return waitForApp(device, shown);
}

/** The app's page, when it shows this. For when Android started the app itself. */
export async function waitForApp(device: AndroidDevice, shown: (page: Page) => Locator): Promise<Page> {
    const deadline = Date.now() + 60_000;
    let seen = 'no WebView of the app';
    while (Date.now() < deadline) {
        const found = await findPage(device, shown);
        if (found.page) return found.page;
        seen = found.seen;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`the app never finished starting (last seen: ${seen})`);
}

/** Kill the app the way Android does, and wait until its WebView is gone. */
export async function stop(device: AndroidDevice) {
    await device.shell(`am force-stop ${APP_ID}`);
    await expect.poll(() => appWebViews(device).length, { timeout: 30_000 }).toBe(0);
}

/** Close the app the way Android does to free memory, while another app's screen is in front of it. */
export async function closeInBackground(device: AndroidDevice) {
    await expect.poll(async () => {
        // Only closes an app that is not in front. Android 8.1 needs the user.
        await device.shell(`am kill --user 0 ${APP_ID}`);
        return (await device.shell(`pidof ${APP_ID}`)).toString().trim();
    }, { timeout: 30_000 }).toBe('');
    await expect.poll(() => appWebViews(device).length, { timeout: 30_000 }).toBe(0);
}

/** What runs behind "Downloads" on Android's own screens, up to Android 10. */
const DOWNLOADS = 'android.process.media';

/**
 * Do something while "Downloads" gives no answer, like a cloud app that waits for a slow connection.
 * Android can still show its screens, but whoever opens a file there waits until this is over.
 */
export async function whileDownloadsIsSlow(device: AndroidDevice, task: () => Promise<void>) {
    // The emulator's Android lets a test be root. The state is T while a process is stopped.
    const signal = async (name: 'STOP' | 'CONT') => (await device.shell(`pid=$(pidof ${DOWNLOADS}); su 0 kill -${name} $pid; ps -o S= -p $pid`)).toString().trim();
    expect(await signal('STOP'), `the state of ${DOWNLOADS}`).toBe('T');
    try {
        await task();
    } finally {
        await signal('CONT');
    }
}

function appWebViews(device: AndroidDevice) {
    return device.webViews().filter((webView) => webView.pkg() === APP_ID);
}

/** The app's page with `shown` on screen, and what was found, for the error message. */
async function findPage(device: AndroidDevice, shown: (page: Page) => Locator): Promise<{ page?: Page; seen: string }> {
    const seen: string[] = [];
    for (const webView of appWebViews(device)) {
        const pages = await within(5_000, async () => (await webView.page()).context().pages());
        if (!pages) {
            seen.push(`process ${webView.pid()}: no answer`);
            continue;
        }
        for (const page of pages) {
            if (await within(5_000, () => shown(page).isVisible())) return { page, seen: '' };
            seen.push(`process ${webView.pid()}: ${page.url()} without ${shown(page)}`);
        }
    }
    return { seen: seen.join('; ') || 'no WebView of the app' };
}

/**
 * The result of `task`, or undefined if it fails or takes longer than `ms`. A page that has
 * gone away can make Playwright wait forever, and must not hold up looking at the others.
 */
async function within<T>(ms: number, task: () => Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
    });
    try {
        return await Promise.race([task().catch(() => undefined), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/** Every file the app has on the phone, as a path inside the app's own folder. */
export async function listAppFiles(device: AndroidDevice): Promise<string[]> {
    return (await device.shell(`run-as ${APP_ID} find . -type f`)).toString().split('\n').filter(Boolean);
}

/** Take away the app's right to open one of its own files, so that reading it fails. */
export async function makeUnreadable(device: AndroidDevice, path: string): Promise<void> {
    const output = (await device.shell(`run-as ${APP_ID} sh -c 'chmod 000 ${path} && ! cat ${path} 2>/dev/null && echo unreadable'`)).toString();
    if (output.trim() !== 'unreadable') throw new Error(`${path} can still be read, or is not there: ${output.slice(0, 200)}`);
}

/** Call a method of the app's native SQLite plugin, from inside the app. */
export async function callSqlite<T = unknown>(page: Page, method: string, options: Record<string, unknown>): Promise<T> {
    const result = await page.evaluate(async ({ method, options }) => {
        type Plugin = Record<string, (options: unknown) => Promise<unknown>>;
        const plugins = (window as unknown as { Capacitor: { Plugins: Record<string, Plugin> } }).Capacitor.Plugins;
        return plugins.CapacitorSQLite[method](options);
    }, { method, options });
    return result as T;
}

/** Run a query through the app's native SQLite plugin. */
export async function query(page: Page, statement: string, values: unknown[] = [], database = DATABASE): Promise<Row[]> {
    const result = await callSqlite<{ values?: Row[] }>(page, 'query', { database, statement, values, readonly: false });
    return result.values ?? [];
}

/** Run SQL statements through the app's native SQLite plugin, in one transaction. */
export async function execute(page: Page, statements: string): Promise<void> {
    await callSqlite(page, 'execute', { database: DATABASE, statements, transaction: true, readonly: false });
}

/** Every row of every table, read through the app. */
export async function snapshotAll(page: Page, database = DATABASE): Promise<Record<string, Row[]>> {
    const tables = await query(page, `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_%' ORDER BY name`, [], database);
    const snapshot: Record<string, Row[]> = {};
    for (const { name } of tables) {
        snapshot[String(name)] = await query(page, `SELECT * FROM ${name} ORDER BY rowid`, [], database);
    }
    return snapshot;
}

/** The schema, with comments and spacing removed so that equal schemas compare equal. */
export async function readSchema(page: Page): Promise<string[]> {
    const rows = await query(page, `SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_%' ORDER BY type, name`);
    return rows.map((row) => {
        const sql = String(row.sql ?? '')
            .split('\n')
            .filter((line) => !line.trim().startsWith('--'))
            .join(' ')
            .replace(/\s+/g, ' ')
            .replace(/\s*([(),;])\s*/g, '$1')
            .trim();
        return `${row.type} ${row.name}: ${sql}`;
    });
}

/** Pots whose stored balance differs from the sum of their live transactions. */
export async function wrongBalances(page: Page): Promise<Row[]> {
    return query(page, `
        SELECT a.id, a.balance, COALESCE(SUM(
            CASE t.type WHEN 'DEPOSIT' THEN t.amount WHEN 'EXPENSE' THEN -t.amount ELSE 0 END
        ), 0) AS expected
        FROM accounts a
        LEFT JOIN transactions t ON t.account_id = a.id AND t.deleted_at IS NULL
        GROUP BY a.id
        HAVING a.balance != expected
    `);
}

export function requiredEnv(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`Set ${name}`);
    return value;
}
