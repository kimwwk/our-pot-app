/**
 * The copy of the user's data that is saved before a restore replaces it, for undo.
 *
 * Every restore gives the database the next "restore number", in the same transaction that
 * replaces the data. The copy made for restore 5 is called before-restore-5.json. So the copy
 * that counts is always the one with the database's own number: a restore that was cut off
 * leaves the number, and with it the earlier copy, as they were.
 *
 * The number is SQLite's user_version. Only the SQLite plugin's own import also sets it.
 */
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { RestoreError, USER_TABLES, type TableRows } from './backup-file';

/** There is a safety copy, but it can't be read now. */
export class UnreadableCopyError extends RestoreError {
    constructor() {
        super("The older data saved for undo can't be read, so you can't undo now. Closing the app and opening it again may help.");
    }
}

/**
 * Android leaves this folder out of its own backups and phone-to-phone transfers
 * (res/xml/backup_rules.xml and data_extraction_rules.xml). So a new phone can have a
 * restore number without a copy. Then there is nothing to undo.
 */
const FOLDER = 'safety-copy';
const fileName = (restoreNumber: number) => `before-restore-${restoreNumber}.json`;
const location = (restoreNumber: number) => ({ path: `${FOLDER}/${fileName(restoreNumber)}`, directory: Directory.Data });

export interface SafetyCopy {
    /** When these were the phone's data. */
    savedAt: string;
    tables: TableRows[];
    /** The fingerprint of what the restore put on the phone, if it came from a backup file. */
    restored: string | null;
}

export async function readRestoreNumber(db: SQLiteDBConnection): Promise<number> {
    const restoreNumber = Number((await db.query('PRAGMA user_version')).values?.[0]?.user_version);
    // The Android plugin answers a query on a closed database with no rows instead of an error.
    if (!Number.isInteger(restoreNumber)) throw new Error('The database cannot be read');
    return restoreNumber;
}

/** Every row of the user's tables. */
export async function readTables(db: SQLiteDBConnection): Promise<TableRows[]> {
    const tables: TableRows[] = [];
    for (const name of USER_TABLES) {
        const columns = ((await db.query(`PRAGMA table_info(${name})`)).values ?? []).map((column) => String(column.name));
        const rows = (await db.query(`SELECT * FROM ${name} ORDER BY rowid`)).values ?? [];
        tables.push({ name, columns, rows: rows.map((row) => columns.map((column) => row[column] ?? null)) });
    }
    return tables;
}

/** Save the copy for a restore that is about to happen. Throws unless it is really there. */
export async function saveSafetyCopy(restoreNumber: number, copy: SafetyCopy): Promise<void> {
    const data = JSON.stringify(copy);
    await Filesystem.writeFile({ ...location(restoreNumber), data, encoding: Encoding.UTF8, recursive: true });
    const saved = await Filesystem.readFile({ ...location(restoreNumber), encoding: Encoding.UTF8 });
    if (saved.data !== data) throw new Error('The safety copy differs from the data');
}

/**
 * The data from before the last restore, or null if this phone has none. Throws an UnreadableCopyError
 * if there is a copy but it can't be read: a restore may delete that one only if the user was told.
 */
export async function loadSafetyCopy(db: SQLiteDBConnection): Promise<SafetyCopy | null> {
    const copy = location(await readRestoreNumber(db));
    let content: string;
    try {
        content = String((await Filesystem.readFile({ ...copy, encoding: Encoding.UTF8 })).data);
    } catch (error) {
        if (isMissingFile(error)) return null;
        console.error('Failed to read the safety copy:', error);
        throw new UnreadableCopyError();
    }
    try {
        return JSON.parse(content);
    } catch {
        return null;
    }
}

/** The file plugin's error for a file that is not there: a code on Android, only a message on the web. */
function isMissingFile(error: unknown): boolean {
    const { code, message } = error as { code?: string; message?: string };
    return code === 'OS-PLUG-FILE-0008' || message === 'File does not exist.';
}

/** Remove what earlier restores left behind, and keep the copy that counts. */
export async function deleteOtherSafetyCopies(db: SQLiteDBConnection): Promise<void> {
    const keep = fileName(await readRestoreNumber(db));
    const { files } = await Filesystem.readdir({ path: FOLDER, directory: Directory.Data });
    for (const { name } of files) {
        if (name !== keep) await Filesystem.deleteFile({ path: `${FOLDER}/${name}`, directory: Directory.Data });
    }
}
