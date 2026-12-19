/**
 * Backup files on the phone. The app's backup is the SQLite plugin's JSON export
 * (lib/data/export). exportAndReimport() checks that the export holds everything: it has the
 * phone's native plugin import it into a separate database, so the app's data is never
 * touched, and returns what came back.
 */
import type { Page } from '@playwright/test';
import { callSqlite, execute, query, snapshotAll, type Row } from './app';

const ROUND_TRIP_DB = 'backup_roundtrip_check';

export interface RoundTrip {
    /** Every row of every table in the re-imported database. */
    rows: Record<string, Row[]>;
    /**
     * Each pot's balance added up from its transactions: importing re-fires the
     * balance triggers, so the balances in `rows` are not those in the export.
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

/**
 * Restore a backup of this phone the way versions up to 2.1.1 do: the plugin drops the tables
 * and makes new ones from the backup file, and the app corrects the balances. Start the app
 * again after this: it has lost its connection to the database.
 */
export async function restoreLikeVersion2_1_1(page: Page) {
    const backup = await exportToJson(page);
    await callSqlite(page, 'closeConnection', { database: 'ourpot_db', readonly: false });
    await callSqlite(page, 'importFromJson', { jsonstring: JSON.stringify(backup.export) });
    await callSqlite(page, 'createConnection', { database: 'ourpot_db', version: 1, encrypted: false, mode: 'no-encryption', readonly: false });
    await callSqlite(page, 'open', { database: 'ourpot_db', readonly: false });
    await execute(page, `
        UPDATE accounts SET balance = (
            SELECT COALESCE(SUM(CASE type WHEN 'DEPOSIT' THEN amount ELSE -amount END), 0)
            FROM transactions WHERE account_id = accounts.id AND deleted_at IS NULL
        );
    `);
}

/** Enough for the restore to take long enough to be cut off in the middle. */
const TRANSACTIONS_IN_BIG_BACKUP = 20_000;

/** This phone's backup as if it came from another one: its newest pot has another id and name, and many more expenses. */
export async function makeBigBackupOfAnotherPhone(page: Page) {
    const [pot] = await query(page, 'SELECT id FROM accounts ORDER BY created_at DESC LIMIT 1');
    const otherId = `OTHER${String(pot.id).slice(5)}`;
    const json = JSON.parse(JSON.stringify(await exportToJson(page)).replaceAll(String(pot.id), otherId)) as {
        export: { tables: { name: string; schema: { column?: string }[]; values?: unknown[][] }[] };
    };
    const tables = json.export.tables.map(({ name, schema, values = [] }) => ({ name, columns: schema.flatMap(({ column }) => column ?? []), values }));
    const table = (name: string) => tables.find((candidate) => candidate.name === name)!;
    const at = (name: string, column: string) => table(name).columns.indexOf(column);

    const account = table('accounts').values.find((row) => row[at('accounts', 'id')] === otherId)!;
    account[at('accounts', 'name')] = 'Another phone';
    const expense = table('transactions').values.find((row) => row[at('transactions', 'account_id')] === otherId)!;
    for (let i = 1; i <= TRANSACTIONS_IN_BIG_BACKUP; i++) {
        const copy = [...expense];
        copy[at('transactions', 'id')] = `BIG-${i}`;
        copy[at('transactions', 'amount')] = i;
        table('transactions').values.push(copy);
        account[at('accounts', 'balance')] = Number(account[at('accounts', 'balance')]) - i;
    }

    const rows = Object.fromEntries(tables.map(({ name, columns, values }) =>
        [name, values.map((row): Row => Object.fromEntries(columns.map((column, i) => [column, row[i]])))]));
    return { file: { name: 'another-phone.db', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify(json)) }, rows };
}

export async function exportAndReimport(page: Page): Promise<RoundTrip> {
    const exported = await exportToJson(page);
    // The plugin imports the unwrapped `export` object; here under another name.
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
