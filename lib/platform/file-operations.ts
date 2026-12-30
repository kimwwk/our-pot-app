import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { isNativePlatform } from './platform-detect';
import { toast } from 'sonner';

/** Android's own "save" screen. What it answers is explained in android/app/src/main/java/com/ourpot/app/SaveFilePlugin.java. */
const SaveFile = registerPlugin<{
    save(options: { path: string; name: string }): Promise<SaveFileAnswer>;
    waitForCopy(): Promise<void>;
}>('SaveFile');
type SaveFileAnswer = { name?: string; checked?: boolean } | undefined;
type SaveFileError = { message?: string; code?: string; data?: { name?: string } };

/** The copy that SaveFile reads. Always the same name, so one that was left behind is replaced. */
const TEMPORARY_BACKUP = { path: 'backup-to-save.db', directory: Directory.Cache };

/**
 * Convert ArrayBuffer to base64 string
 * Required for Capacitor Filesystem on some platforms
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

/**
 * Convert base64 string to ArrayBuffer
 * For reading Capacitor Filesystem data
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

/**
 * Download a Blob in the browser
 * Creates a temporary anchor element to trigger download
 */
export function downloadBlobInBrowser(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Clean up the URL after a short delay
    setTimeout(() => URL.revokeObjectURL(url), 100);
}

/**
 * Whether the user has to choose where a backup goes. On Android 10 and older the app may not
 * write to the phone's Documents folder without a storage permission, and it does not ask for one.
 */
export async function userChoosesBackupPlace(): Promise<boolean> {
    if (!isNativePlatform()) return false;
    const { publicStorage } = await Filesystem.checkPermissions();
    return publicStorage !== 'granted';
}

export interface SavedBackup {
    /** The name the file was saved under. */
    name: string;
    /** The file's address for shareFile(). Missing when the user chose the place. */
    uri?: string;
    /** The whole file was written, but the app could not read the same content back from the place the user chose. */
    notChecked?: boolean;
}

/** How saving a backup ended. With a problem there is no backup, and the problem is what to tell the user. */
export type BackupOutcome = { saved: SavedBackup } | { problem: string };

/**
 * Save a backup file to device storage or download in browser
 * @param fileData - The file data as Uint8Array
 * @param filename - The filename to save
 */
export async function saveBackupFile(
    fileData: Uint8Array,
    filename: string
): Promise<BackupOutcome> {
    if (isNativePlatform()) {
        const base64Data = arrayBufferToBase64(fileData.buffer as ArrayBuffer);
        if (await userChoosesBackupPlace()) return saveWhereUserChooses(base64Data, filename);

        // Native: Use Capacitor Filesystem
        try {
            const result = await Filesystem.writeFile({
                path: filename,
                data: base64Data,
                directory: Directory.Documents,
            });
            return { saved: { name: filename, uri: result.uri } };
        } catch (error) {
            console.error('Failed to save backup file:', error);
            throw new Error('Failed to save backup file. Please check storage permissions.');
        }
    } else {
        // Web: Use browser download
        try {
            const blob = new Blob([fileData.buffer as ArrayBuffer], { type: 'application/x-sqlite3' });
            downloadBlobInBrowser(blob, filename);
            return { saved: { name: filename } };
        } catch (error) {
            console.error('Failed to download backup file:', error);
            throw new Error('Failed to download backup file.');
        }
    }
}

async function saveWhereUserChooses(base64Data: string, filename: string): Promise<BackupOutcome> {
    try {
        const { uri } = await Filesystem.writeFile({ ...TEMPORARY_BACKUP, data: base64Data });
        return outcomeOf(await SaveFile.save({ path: uri, name: filename }));
    } catch (error) {
        return problemOf(error as SaveFileError);
    } finally {
        await deleteTemporaryBackup();
    }
}

/**
 * Android can close the app while its save screen is open, to free memory. After the user is done there,
 * Android starts the app again and the file is still saved, but nothing waits for saveBackupFile() any
 * more. This tells how it ended.
 * @returns a function that stops listening
 */
export function onBackupSavedAfterRestart(listener: (outcome: BackupOutcome) => void): () => void {
    const listening = App.addListener('appRestoredResult', async ({ pluginId, data, error }) => {
        if (pluginId !== 'SaveFile') return;
        await deleteTemporaryBackup();
        listener(error ? problemOf(error) : outcomeOf(data));
    });
    return () => void listening.then((handle) => handle.remove());
}

/**
 * Wait until Android has saved the backup from before the app was closed and opened again, if there is
 * one. It is still reading the temporary copy, which a new backup would replace.
 */
export async function earlierBackupIsSaved(): Promise<void> {
    if (!isNativePlatform()) return;
    await SaveFile.waitForCopy().catch((error) => console.error('Failed to wait for the earlier backup:', error));
}

async function deleteTemporaryBackup() {
    await Filesystem.deleteFile(TEMPORARY_BACKUP).catch(() => undefined);
}

function outcomeOf(answer: SaveFileAnswer): BackupOutcome {
    if (answer?.name === undefined) return { problem: 'No backup was made, because you did not save the file.' };
    return { saved: { name: answer.name, notChecked: !answer.checked } };
}

/** Only call a file incomplete when the app wrote to it: another file the user sees may be a good backup. */
function problemOf(error: SaveFileError): BackupOutcome {
    console.error('Failed to save backup file:', error);
    if (error.code === 'NOT_COMPLETE') {
        return { problem: `The file "${error.data?.name}" is not a complete backup. Do not use it. Try again, or choose another place.` };
    }
    if (error.code === 'NO_APP') {
        return { problem: 'No backup was made, because this phone has no app to save files with.' };
    }
    if (error.code === 'NOT_OPENED') {
        return { problem: 'No backup was made, because the place you chose did not open the file. Try again, or choose another place.' };
    }
    if (/ENOSPC|No space left/.test(error.message ?? '')) {
        return { problem: 'No backup was made, because the phone is full. Free some space and try again.' };
    }
    return { problem: 'No backup was made, because something went wrong in the app. Try again.' };
}

/**
 * Share a file using native share sheet or show message on web
 * @param fileUri - The file URI (from saveBackupFile)
 * @param filename - The filename for sharing
 */
export async function shareFile(fileUri: string, filename: string): Promise<void> {
    if (isNativePlatform()) {
        // Native: Use Android share sheet
        try {
            await Share.share({
                title: 'Backup Database',
                text: 'OurPot database backup',
                url: fileUri,
                dialogTitle: 'Share backup file',
            });
        } catch (error) {
            console.error('Failed to share file:', error);
            // User might have cancelled, that's okay
            if (error && typeof error === 'object' && 'message' in error) {
                const message = (error as { message: string }).message;
                if (!message.includes('cancel')) {
                    throw new Error('Failed to share file.');
                }
            }
        }
    } else {
        // Web: Check for Web Share API
        if (navigator.share) {
            try {
                await navigator.share({
                    title: 'OurPot Backup',
                    text: filename,
                });
            } catch (error) {
                // User cancelled or not supported
                console.log('Share cancelled or not supported');
            }
        } else {
            // File already downloaded, just show message
            toast.success('File downloaded to Downloads folder');
        }
    }
}

/**
 * Pick a backup file from device storage or browser file picker
 * @returns The file data and name, or null if cancelled
 */
export async function pickBackupFile(): Promise<{ data: Uint8Array; name: string } | null> {
    if (isNativePlatform()) {
        // Native: Use Capacitor Filesystem with file picker
        // Note: Capacitor doesn't have a built-in file picker, so we'll use
        // the native file picker through a different approach
        // For now, we'll implement a simple approach using the web input
        // This will be improved in the future with a proper native file picker
        return pickFileInBrowser();
    } else {
        // Web: Use HTML file input
        return pickFileInBrowser();
    }
}

/**
 * Pick a file using browser file input
 * Works on both web and native (as fallback)
 */
function pickFileInBrowser(): Promise<{ data: Uint8Array; name: string } | null> {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.db,application/x-sqlite3,application/octet-stream';
        input.style.display = 'none';

        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) {
                resolve(null);
                return;
            }

            try {
                const arrayBuffer = await file.arrayBuffer();
                resolve({
                    data: new Uint8Array(arrayBuffer),
                    name: file.name,
                });
            } catch (error) {
                console.error('Failed to read file:', error);
                toast.error('Failed to read file');
                resolve(null);
            }

            // Clean up
            document.body.removeChild(input);
        };

        input.oncancel = () => {
            document.body.removeChild(input);
            resolve(null);
        };

        document.body.appendChild(input);
        input.click();
    });
}
