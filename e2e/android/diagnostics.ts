/**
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

/** Call after each test. Does nothing when the test passed. */
export async function saveDiagnosticsOnFailure(testInfo: TestInfo) {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const [name, command] of Object.entries(REPORTS)) {
        // One report that cannot be read must not cost the others.
        const content = await adb(command).catch((error: Error) => Buffer.from(`Could not read this: ${error.message}`));
        fs.writeFileSync(testInfo.outputPath(name), content);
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
