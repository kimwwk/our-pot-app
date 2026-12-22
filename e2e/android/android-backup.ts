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
const BACKUPS_FOLDER = '/data/data/com.android.localtransport/files';

/**
 * Versions up to 2.1.2-beta.6 made this file at every start, and it stays on the phone after an
 * update. Its key never leaves the phone and goes when the app is uninstalled, so a backup must
 * not hold it.
 */
export const ENCRYPTED_SETTINGS = 'sqlite_encrypted_shared_prefs.xml';

/** Put a file where those versions left theirs. Its content does not matter here. */
export async function leaveOldEncryptedSettings(device: AndroidDevice) {
    const folder = `/data/data/${APP_ID}/shared_prefs`;
    const files = await device.shell(`run-as ${APP_ID} sh -c 'mkdir -p ${folder} && echo "<map />" > ${folder}/${ENCRYPTED_SETTINGS} && ls ${folder}'`);
    if (!files.includes(ENCRYPTED_SETTINGS)) throw new Error(`Could not write the file:\n${files}`);
}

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
    return device.shell(`su 0 cat ${await findAndroidBackup(device)}`);
}

/** Delete the backup, if there is one, so that later installs start empty. `bmgr wipe` leaves it in place. */
export async function deleteAndroidBackup(device: AndroidDevice) {
    await device.shell(`su 0 find ${BACKUPS_FOLDER} -type f -name ${APP_ID} -delete`);
    const left = await findAndroidBackups(device);
    if (left.length > 0) throw new Error(`Could not delete the backup: ${left}`);
}

async function findAndroidBackup(device: AndroidDevice): Promise<string> {
    const backups = await findAndroidBackups(device);
    if (backups.length !== 1) throw new Error(`Expected one backup of the app, found: ${backups.join(', ') || 'none'}`);
    return backups[0];
}

async function findAndroidBackups(device: AndroidDevice): Promise<string[]> {
    const output = await device.shell(`su 0 find ${BACKUPS_FOLDER} -type f -name ${APP_ID} 2>/dev/null`);
    return output.toString().split('\n').filter(Boolean);
}
