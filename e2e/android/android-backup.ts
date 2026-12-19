/**
 * Android's own backup of the app (allowBackup in AndroidManifest.xml), not the one in Settings.
 * Android puts it back when the app is installed on a new phone, or again on the same one.
 *
 * Android's test transport stands in for Google's: it keeps the backup on the emulator.
 * https://developer.android.com/identity/data/testingbackup
 */
import type { AndroidDevice } from '@playwright/test';
import { APP_ID } from './app';

const TEST_TRANSPORT = 'com.android.localtransport/.LocalTransport';

/** To the user's Google account, or straight from the old phone to the new one. */
export type BackupWay = 'cloud backup' | 'phone-to-phone transfer';

/**
 * Let Android back up the app now. The next install puts it back.
 * The app must have run since it was last stopped: Android skips stopped apps.
 */
export async function backUpWithAndroid(device: AndroidDevice, way: BackupWay) {
    await device.shell('input keyevent KEYCODE_HOME');
    await device.shell('bmgr enable true');
    await device.shell(`bmgr transport ${TEST_TRANSPORT}`);
    await device.shell(`settings put secure backup_local_transport_parameters is_device_transfer=${way === 'phone-to-phone transfer'}`);
    const output = (await device.shell(`bmgr backupnow ${APP_ID}`)).toString();
    if (!output.includes(`Package ${APP_ID} with result: Success`)) throw new Error(`Android did not back up the app:\n${output}`);
}

/** What Android saved in the last backup: a tar archive of the app's files. */
export async function readAndroidBackup(device: AndroidDevice): Promise<Buffer> {
    const path = (await device.shell(`su 0 find /data/data/com.android.localtransport/files -type f -name ${APP_ID}`)).toString().trim();
    if (!path || path.includes('\n')) throw new Error(`Expected one backup of the app, found: ${path || 'none'}`);
    return device.shell(`su 0 cat ${path}`);
}

/** Delete the backup, so that later installs start empty again. */
export async function deleteAndroidBackup(device: AndroidDevice) {
    await device.shell(`bmgr wipe ${TEST_TRANSPORT} ${APP_ID}`);
}
