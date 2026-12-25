/**
 * Reads a backup file, and refuses one that cannot be restored completely.
 * Nothing here changes the database.
 *
 * A backup is the JSON of the SQLite plugin's exportToJson('full'):
 * { export: { tables: [{ name, schema: [{ column, value }, ...], values: [[...], ...] }, ...] } }
 */
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { migrations } from '../migrations/migrate';

/** The tables that hold the user's data, each after the tables its rows refer to. */
export const USER_TABLES = ['accounts', 'members', 'categories', 'transactions', 'changesets', 'change_requests'];

/** A table's rows, each with its values in the order of `columns`. */
export interface TableRows {
    name: string;
    columns: string[];
    rows: unknown[][];
}

/** Why nothing was restored, in words for the user. The phone's data is as it was. */
export class RestoreError extends Error {}

const NOT_A_BACKUP = 'This file is not an Our Pot backup.';
const CUT_SHORT = 'This backup file is damaged or was cut short.';
const NEWER = 'This backup was made by a newer version of Our Pot, so update the app first.';
const INCOMPLETE = 'This backup is incomplete: some of the data Our Pot needs is missing.';
const DAMAGED = "This backup is damaged: some of its records can't be read.";

export function readBackupFile(file: Uint8Array): TableRows[] {
    let json;
    try {
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file));
    } catch {
        const start = new TextDecoder().decode(file.subarray(0, 20));
        throw new RestoreError(start.startsWith('{"export":') ? CUT_SHORT : NOT_A_BACKUP);
    }

    const tables = (json?.export ?? json)?.tables;
    if (!Array.isArray(tables) || !tables.some((table) => USER_TABLES.includes(table?.name))) {
        throw new RestoreError(NOT_A_BACKUP);
    }
    return tables.map((table) => {
        const { name, schema, values = [] } = table ?? {}; // the plugin leaves `values` out of a table without rows
        if (!Array.isArray(schema) || !Array.isArray(values) || !values.every(Array.isArray)) throw new RestoreError(DAMAGED);
        const fields = schema.filter((entry) => entry?.column);
        // The plugin writes the text "null" as an empty value. A required text is never empty, so there it was that word.
        const isRequiredText = fields.map((field) => /^TEXT\b.*\bNOT NULL\b/i.test(field.value));
        const rows = values.map((row) => row.map((value: unknown, index: number) => (value === null && isRequiredText[index] ? 'null' : value)));
        return { name, columns: fields.map((field) => field.column), rows };
    });
}

/** Throw a RestoreError unless every record of the backup fits in this version's tables. */
export async function checkBackup(db: SQLiteDBConnection, backup: TableRows[]): Promise<void> {
    const rowsOf = async (sql: string) => (await db.query(sql)).values ?? [];
    const tables = new Map(backup.map((table) => [table.name, table]));

    const applied = tables.get('schema_migrations');
    const madeWith = Math.max(0, ...(applied?.rows ?? []).map((row) => Number(row[applied!.columns.indexOf('version')])));
    if (migrations.every((migration) => migration.version < madeWith)) throw new RestoreError(NEWER);
    const addedSince = migrations.filter((migration) => migration.version > madeWith).flatMap((migration) => migration.addedColumns ?? []);

    const ids: Record<string, Set<unknown>> = {};
    for (const name of USER_TABLES) {
        const table = tables.get(name);
        if (!table) throw new RestoreError(INCOMPLETE);
        const { columns, rows } = table;
        const onPhone = await rowsOf(`PRAGMA table_info(${name})`);
        if (columns.some((column) => !onPhone.some((known) => known.name === column))) throw new RestoreError(NEWER);
        if (onPhone.some((known) => !columns.includes(known.name) && !addedSince.includes(`${name}.${known.name}`))) throw new RestoreError(INCOMPLETE);

        const at = (column: string) => columns.indexOf(column);
        const required = onPhone.filter((known) => (known.notnull || known.pk) && columns.includes(known.name)).map((known) => at(known.name));
        const references = (await rowsOf(`PRAGMA foreign_key_list(${name})`)).map((key) => ({ from: at(key.from), to: ids[key.table] }));
        ids[name] = new Set(rows.map((row) => row[at('id')]));

        const readable = ids[name].size === rows.length && rows.every((row) => row.length === columns.length
            && required.every((index) => row[index] != null)
            && references.every(({ from, to }) => row[from] == null || to.has(row[from]))
            && (name !== 'transactions' || (typeof row[at('amount')] === 'number' && ['DEPOSIT', 'EXPENSE'].includes(String(row[at('type')])))));
        if (!readable) throw new RestoreError(DAMAGED);
    }

    // Without a pot the app would have nothing to open.
    if (liveRows(backup, 'accounts').length === 0) throw new RestoreError(INCOMPLETE);
}

/** The records the user sees: deleted ones stay in the tables, with a deleted_at. */
function liveRows(backup: TableRows[], name: string): Record<string, unknown>[] {
    const { columns, rows } = backup.find((table) => table.name === name)!;
    return rows
        .map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])))
        .filter((row) => row.deleted_at == null);
}

export interface BackupContents {
    transactionCount: number;
    accountCount: number;
    memberCount: number;
    categoryCount: number;
    oldestTransaction: string | null;
    newestTransaction: string | null;
}

/** What to show the user about a backup that passed checkBackup. Members are the people, without The Pot. */
export function describeBackup(backup: TableRows[]): BackupContents {
    const transactions = liveRows(backup, 'transactions');
    const dates = transactions.map((row) => row.date).filter(Boolean).map(String).sort();
    return {
        transactionCount: transactions.length,
        accountCount: liveRows(backup, 'accounts').length,
        memberCount: liveRows(backup, 'members').filter((member) => !member.is_kitty).length,
        categoryCount: liveRows(backup, 'categories').length,
        oldestTransaction: dates[0] ?? null,
        newestTransaction: dates.at(-1) ?? null,
    };
}
