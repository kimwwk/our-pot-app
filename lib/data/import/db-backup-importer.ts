/**
 * Replaces all of the user's data with that of a backup, and undoes it.
 *
 * Everything that changes the database is one executeSet() call, which the plugin runs as one
 * transaction. If it fails, or Android closes the app in the middle, SQLite undoes all of it:
 * the phone has either all of the old data or all of the restored data.
 */
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { checkBackup, RestoreError, USER_TABLES, type TableRows } from './backup-file';
import { deleteOtherSafetyCopies, loadSafetyCopy, readRestoreNumber, readTables, saveSafetyCopy } from './safety-copy';

const NO_SAFETY_COPY = "A safety copy of your current data couldn't be saved. Is the phone's storage full?";
const NOT_RESTORED = "The data couldn't be restored.";

/** Far below the number of values SQLite allows in one statement. */
const ROWS_PER_INSERT = 50;

/** Restore a backup that readBackupFile has read. */
export async function restoreBackup(db: SQLiteDBConnection, backup: TableRows[]): Promise<void> {
    await checkBackup(db, backup);
    await replaceData(db, backup, true);
}

/** Bring back the data from before the last restore. The data it replaces becomes the safety copy. */
export async function undoLastRestore(db: SQLiteDBConnection): Promise<void> {
    const copy = await loadSafetyCopy(db);
    if (!copy) throw new RestoreError(NOT_RESTORED);
    await replaceData(db, copy.tables, false);
}

/** Throws a RestoreError if the phone still has the data it had. */
async function replaceData(db: SQLiteDBConnection, tables: TableRows[], isBackupFile: boolean): Promise<void> {
    const restoreNumber = await readRestoreNumber(db);
    const current = await readTables(db);

    try {
        // Someone who tries one backup after another wants the way back to their own data. While the
        // phone has exactly what a backup file put there, that data is also in the file. The older
        // copy is nowhere else, so keep that one.
        const older = isBackupFile ? await loadSafetyCopy(db) : null;
        const copy = older?.restoredFile && holdsExactly(older.restoredFile, current)
            ? older
            : { savedAt: new Date().toISOString(), tables: current };
        await saveSafetyCopy(restoreNumber + 1, { ...copy, restoredFile: isBackupFile ? tables : null }).catch((error) => {
            console.error('Failed to save the safety copy:', error);
            throw new RestoreError(NO_SAFETY_COPY);
        });

        await db.executeSet(replaceStatements(tables, restoreNumber + 1), true)
            .catch((error) => console.error('Failed to replace the data:', error));
        // The number is part of the transaction, so it tells whether the data was replaced.
        if (await readRestoreNumber(db) === restoreNumber) throw new RestoreError(NOT_RESTORED);

        if (!holdsExactly(await readTables(db), tables)) {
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

/** Whether `actual` has the same rows as `expected`. Balances are left out: a restore corrects them. */
function holdsExactly(actual: TableRows[], expected: TableRows[]): boolean {
    return USER_TABLES.every((name) => {
        const table = (tables: TableRows[]) => tables.find((candidate) => candidate.name === name)!;
        const columns = table(expected).columns.filter((column) => name !== 'accounts' || column !== 'balance');
        const asText = (tables: TableRows[]) => {
            const places = columns.map((column) => table(tables).columns.indexOf(column));
            return table(tables).rows.map((row) => JSON.stringify(places.map((place) => row[place] ?? null))).sort().join('\n');
        };
        return asText(actual) === asText(expected);
    });
}
