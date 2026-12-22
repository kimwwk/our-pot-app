/**
 * The app's backup and restore go through the SQLite plugin's JSON export and
 * import (lib/data/export, lib/data/import). This runs that round trip on the
 * phone's native plugin into a separate database, so the app's data is never
 * touched, and returns what came back.
 */
import type { Page } from '@playwright/test';
import { callSqlite, query, snapshotAll, type Row } from './app';

const ROUND_TRIP_DB = 'backup_roundtrip_check';

export interface RoundTrip {
    /** Every row of every table in the re-imported database. */
    rows: Record<string, Row[]>;
    /**
     * Each pot's balance as the app's restore sets it: importing re-fires the
     * balance triggers, so restore recalculates balances from the transactions.
     */
    recalculatedBalances: Row[];
}

/** Same call as exportDatabase(): db.exportToJson('full'). */
function exportToJson(page: Page) {
    return callSqlite<{ export: Record<string, unknown> }>(page, 'exportToJson', {
        database: 'ourpot_db', jsonexportmode: 'full', readonly: false, encrypted: false,
    });
}

/** A backup file of what is on the phone now, with the same content as the one Backup saves. */
export async function makeBackupFile(page: Page) {
    const content = JSON.stringify(await exportToJson(page));
    return { name: 'ourpot-backup.db', mimeType: 'application/octet-stream', buffer: Buffer.from(content) };
}

export async function exportAndReimport(page: Page): Promise<RoundTrip> {
    const exported = await exportToJson(page);
    // importDatabase() imports the unwrapped `export` object; here under another name.
    const backup = { ...exported.export, database: ROUND_TRIP_DB };
    await callSqlite(page, 'importFromJson', { jsonstring: JSON.stringify(backup) });

    await callSqlite(page, 'createConnection', { database: ROUND_TRIP_DB, version: 1, encrypted: false, mode: 'no-encryption', readonly: false });
    await callSqlite(page, 'open', { database: ROUND_TRIP_DB, readonly: false });
    try {
        return {
            rows: await snapshotAll(page, ROUND_TRIP_DB),
            recalculatedBalances: await query(page, `
                SELECT a.id, COALESCE(SUM(
                    CASE t.type WHEN 'DEPOSIT' THEN t.amount WHEN 'EXPENSE' THEN -t.amount ELSE 0 END
                ), 0) AS balance
                FROM accounts a
                LEFT JOIN transactions t ON t.account_id = a.id AND t.deleted_at IS NULL
                GROUP BY a.id
                ORDER BY a.rowid
            `, [], ROUND_TRIP_DB),
        };
    } finally {
        await callSqlite(page, 'deleteDatabase', { database: ROUND_TRIP_DB, readonly: false });
        await callSqlite(page, 'closeConnection', { database: ROUND_TRIP_DB, readonly: false });
    }
}
