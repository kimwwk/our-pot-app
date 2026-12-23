/**
 * Replaces all of the user's data with that of a backup, and undoes it.
 *
 * Everything that changes the database is one executeSet() call, which the plugin runs as one
 * transaction. If it fails, or Android closes the app in the middle, SQLite undoes all of it:
 * the phone has either all of the old data or all of the restored data.
 */
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { checkBackup, RestoreError, USER_TABLES, type TableRows } from './backup-file';
import { deleteOtherSafetyCopies, loadSafetyCopy, readRestoreNumber, readTables, saveSafetyCopy, UnreadableCopyError, type SafetyCopy } from './safety-copy';

const NO_SAFETY_COPY = "A safety copy of your current data couldn't be saved. Is the phone's storage full?";
const NOT_RESTORED = "The data couldn't be restored.";

/** Far below the number of values SQLite allows in one statement. */
const ROWS_PER_INSERT = 50;

/**
 * Restore a backup that readBackupFile has read. An older safety copy that can't be read stops it,
 * unless the user was told that the copy will be lost and chose to go on. Then it goes, also if it
 * could be read again by now: undo must go back to what the user was told.
 */
export async function restoreBackup(db: SQLiteDBConnection, backup: TableRows[], loseOlderCopy = false): Promise<void> {
    await checkBackup(db, backup);
    await replaceData(db, backup, true, loseOlderCopy ? null : await loadSafetyCopy(db));
}

/** Bring back the data from before the last restore. The data it replaces becomes the safety copy. */
export async function undoLastRestore(db: SQLiteDBConnection): Promise<void> {
    const copy = await loadSafetyCopy(db);
    if (!copy) throw new RestoreError(NOT_RESTORED);
    await replaceData(db, copy.tables, false, null);
}

/** What the next restore does to the safety copy that is there. Without savedAt it can't be read. */
export type SafetyCopyPreview = { savedAt: string; stays: boolean } | { savedAt: null; stays: false };

/** What restoring a backup file now does to the safety copy, to tell the user. Null if there is none. */
export async function previewSafetyCopy(db: SQLiteDBConnection): Promise<SafetyCopyPreview | null> {
    try {
        const copy = await loadSafetyCopy(db);
        return copy && { savedAt: copy.savedAt, stays: await staysAtNextRestore(copy, await readTables(db)) };
    } catch (error) {
        if (error instanceof UnreadableCopyError) return { savedAt: null, stays: false };
        throw error;
    }
}

/**
 * Someone who tries one backup after another wants the way back to their own data. While the phone
 * has exactly what a backup file put there, that data is also in the file, but the safety copy is
 * nowhere else. So then the copy stays. Otherwise the data on the phone now takes its place.
 */
async function staysAtNextRestore(copy: SafetyCopy, current: TableRows[]): Promise<boolean> {
    return copy.restored !== null && copy.restored === await fingerprint(current);
}

/** Throws a RestoreError if the phone still has the data it had. `older` is the safety copy that may stay. */
async function replaceData(db: SQLiteDBConnection, tables: TableRows[], isBackupFile: boolean, older: SafetyCopy | null): Promise<void> {
    const restoreNumber = await readRestoreNumber(db);
    const current = await readTables(db);
    const { savedAt, tables: saved } = older && await staysAtNextRestore(older, current)
        ? older
        : { savedAt: new Date().toISOString(), tables: current };
    const restored = isBackupFile ? await fingerprint(tables) : null;

    try {
        await saveSafetyCopy(restoreNumber + 1, { savedAt, tables: saved, restored }).catch((error) => {
            console.error('Failed to save the safety copy:', error);
            throw new RestoreError(NO_SAFETY_COPY);
        });

        await db.executeSet(replaceStatements(tables, restoreNumber + 1), true)
            .catch((error) => console.error('Failed to replace the data:', error));
        // The number is part of the transaction, so it tells whether the data was replaced.
        if (await readRestoreNumber(db) === restoreNumber) throw new RestoreError(NOT_RESTORED);

        if (asText(await readTables(db), tables) !== asText(tables)) {
            await db.executeSet(replaceStatements(current, restoreNumber), true);
            throw new RestoreError(NOT_RESTORED);
        }
    } finally {
        await deleteOtherSafetyCopies(db).catch((error) => console.error('Failed to remove old safety copies:', error));
    }
}

/** The statements that replace every row, correct the balances and set the restore number. */
function replaceStatements(tables: TableRows[], restoreNumber: number): { statement: string; values: unknown[] }[] {
    const set: { statement: string; values: unknown[] }[] = [];
    for (const name of [...USER_TABLES].reverse()) set.push({ statement: `DELETE FROM ${name}`, values: [] });

    const byName = new Map(tables.map((table) => [table.name, table]));
    for (const name of USER_TABLES) {
        const { columns, rows } = byName.get(name)!;
        const placeholders = `(${columns.map(() => '?').join(', ')})`;
        for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
            const part = rows.slice(i, i + ROWS_PER_INSERT);
            set.push({
                statement: `INSERT INTO ${name} (${columns.join(', ')}) VALUES ${part.map(() => placeholders).join(', ')}`,
                values: part.flat(),
            });
        }
    }

    // Adding the transactions changed each pot's balance on top of the one in the backup, and its
    // updated_at. Some old backups also hold a wrong balance, so add it up from the transactions.
    const { columns, rows } = byName.get('accounts')!;
    for (const row of rows) {
        set.push({
            statement: `
                UPDATE accounts SET updated_at = ?, balance = (
                    SELECT COALESCE(SUM(CASE type WHEN 'DEPOSIT' THEN amount WHEN 'EXPENSE' THEN -amount ELSE 0 END), 0)
                    FROM transactions WHERE account_id = accounts.id AND deleted_at IS NULL
                ) WHERE id = ?`,
            values: [row[columns.indexOf('updated_at')], row[columns.indexOf('id')]],
        });
    }

    set.push({ statement: `PRAGMA user_version = ${restoreNumber}`, values: [] });
    return set;
}

/**
 * The rows as text that is the same for the same data, in whatever order the rows and columns are.
 * Left out are balances, which a restore corrects, and empty values, so a column that the backup is
 * too old to have makes no difference. Compares only the columns that `columnsOf` has.
 */
function asText(tables: TableRows[], columnsOf: TableRows[] = tables): string {
    return USER_TABLES.map((name) => {
        const table = (from: TableRows[]) => from.find((candidate) => candidate.name === name)!;
        const { columns, rows } = table(tables);
        const compared = table(columnsOf).columns.filter((column) => name !== 'accounts' || column !== 'balance').sort()
            .map((column) => ({ column, place: columns.indexOf(column) }));
        return rows
            .map((row) => JSON.stringify(compared.map(({ column, place }) => [column, row[place]]).filter(([, value]) => value != null)))
            .sort()
            .join('\n');
    }).join('\n\n');
}

/** A short text to tell later whether data is still the same: the safety copy then needs no second copy of it. */
async function fingerprint(tables: TableRows[]): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(asText(tables)));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
