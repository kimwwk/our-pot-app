/**
 * Fail a test when the app crashed or stopped responding, even if the test went on and passed:
 * the tests open the app again after Android closed it, which would hide a crash.
 *
 * Save why a test failed on the emulator: Android's log, why the app's process
 * went away, which WebView it ran on, and the screen. The files go next to the
 * test's other results, which the workflows upload as an artifact.
 *
 * The repository is public, so anyone can read these files. That is fine only
 * because the emulator has no account on it, the app holds test data, and the
 * emulator workflows use no secrets. Keep it that way.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import type { TestInfo } from '@playwright/test';
import { APP_ID } from './app';

const LOG_BUFFERS = 'main,system,crash,events';

const REPORTS: Record<string, string[]> = {
    'screen.png': ['exec-out', 'screencap', '-p'],
    'logcat.txt': ['logcat', '-d', '-b', LOG_BUFFERS, '-v', 'threadtime'],
    // Empty when nothing crashed.
    'crashes.txt': ['logcat', '-d', '-b', 'crash', '-v', 'threadtime'],
    // What the app was doing each time it stopped responding.
    'anr-traces.txt': ['shell', 'dumpsys', 'dropbox', '--print', 'data_app_anr'],
    // Android's own record of why each process of the app ended.
    'app-exits.txt': ['shell', 'dumpsys', 'activity', 'exit-info', APP_ID],
    'processes.txt': ['shell', 'dumpsys', 'activity', 'processes'],
    'webview.txt': ['shell', 'dumpsys', 'webviewupdate'],
    'memory.txt': ['shell', 'dumpsys', 'meminfo'],
};

/** Make room for the whole run in Android's log: the default keeps only the last moments. */
export async function keepWholeLog() {
    await adb(['logcat', '-G', '16M', '-b', LOG_BUFFERS]);
}

/** The app itself, or another process of it, such as com.ourpot.app:name. */
const APP_PROCESS = `${APP_ID.replace(/\./g, '\\.')}(:[^\\s,]+)?`;
/** Android logs one such line for each crash, and for each time an app stopped responding (an ANR). */
const CRASH_EVENT = new RegExp(`am_(crash|anr) *: \\[\\d+,\\d+,${APP_PROCESS},`);
/** The line of a stack trace that names the app: the first for a crash in Java, the second in native code. */
const CRASH_TRACE = new RegExp(`Process: ${APP_PROCESS}, PID|>>> ${APP_PROCESS} <<<`);

/** Empty the logs that findCrash() reads. */
export async function forgetCrashes() {
    await adb(['logcat', '-c', '-b', 'crash,events']);
}

async function readLog(buffer: 'events' | 'crash'): Promise<string[]> {
    return (await adb(['logcat', '-d', '-v', 'threadtime', '-b', buffer])).toString().split('\n').filter(Boolean);
}

/** An error with what Android logged, if the app crashed or stopped responding. Other apps do not count. */
export async function findCrash(): Promise<Error | undefined> {
    const events = (await readLog('events')).filter((line) => CRASH_EVENT.test(line));
    const traces = await readLog('crash');
    // The other lines of a stack trace come from the same process: the third column.
    const loggedBy = (line: string) => line.split(/\s+/)[2];
    const crashed = new Set(traces.filter((line) => CRASH_TRACE.test(line)).map(loggedBy));
    const lines = [...events, ...traces.filter((line) => crashed.has(loggedBy(line)))];
    return lines.length > 0 ? new Error(`${APP_ID} crashed or stopped responding. Android logged:\n${lines.join('\n')}`) : undefined;
}

/** Like findCrash(), for after a test. Every test that is not skipped starts the app, and Android logs that as events. */
async function findCrashAfterTest(testInfo: TestInfo): Promise<Error | undefined> {
    const crash = await findCrash();
    if (!crash && testInfo.status !== 'skipped' && (await readLog('events')).length === 0) throw new Error("Android's events log is empty after this test, so it cannot show whether the app crashed.");
    return crash;
}

/** Call after each test. Does nothing when the test passed and the app did not crash. */
export async function failOnCrashAndSaveDiagnostics(testInfo: TestInfo) {
    // A log that cannot be read does not show that all is well, so that fails the test too.
    const crash = await findCrashAfterTest(testInfo).catch((error: Error) => error);
    if (!crash && testInfo.status === testInfo.expectedStatus) return;
    for (const [name, command] of Object.entries(REPORTS)) {
        // One report that cannot be read must not cost the others.
        const content = await adb(command).catch((error: Error) => Buffer.from(`Could not read this: ${error.message}`));
        fs.writeFileSync(testInfo.outputPath(name), content);
    }
    if (crash) {
        await forgetCrashes().catch(() => undefined); // or the next test fails for this crash too
        throw crash;
    }
}

/** Run adb itself, not Playwright's connection, which may be what broke. */
function adb(args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        execFile('adb', args, { encoding: 'buffer', timeout: 20_000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
            if (error) reject(error);
            else resolve(stdout);
        });
    });
}
