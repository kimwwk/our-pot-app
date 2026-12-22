/**
 * Read every row of every table, and compare two such snapshots record for record.
 */
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';

export type Row = Record<string, unknown>;
export type Snapshot = Record<string, Row[]>;

/** The tables that hold the user's data. */
export const USER_TABLES = ['accounts', 'members', 'categories', 'transactions', 'changesets', 'change_requests'];

export async function listTables(db: SQLiteDBConnection): Promise<string[]> {
    const result = await db.query(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    );
    return (result.values ?? []).map((row) => row.name as string);
}

export async function snapshot(db: SQLiteDBConnection, tables?: string[]): Promise<Snapshot> {
    const names = tables ?? (await listTables(db));
    const result: Snapshot = {};
    for (const name of names) {
        const rows = await db.query(`SELECT * FROM ${name} ORDER BY rowid`);
        result[name] = (rows.values ?? []) as Row[];
    }
    return result;
}

function rowKey(table: string, row: Row): string {
    if (table === 'schema_migrations') return String(row.version);
    return String(row.id);
}

/**
 * Every row in `before` must still exist in `after` with the same value in
 * every column it had before. New columns and new rows are allowed.
 * Returns a list of human-readable problems (empty when nothing was lost).
 */
export function findLostData(before: Snapshot, after: Snapshot): string[] {
    const problems: string[] = [];
    for (const [table, rows] of Object.entries(before)) {
        const afterRows = after[table];
        if (!afterRows) {
            problems.push(`table ${table} is gone`);
            continue;
        }
        const byKey = new Map(afterRows.map((row) => [rowKey(table, row), row]));
        for (const row of rows) {
            const key = rowKey(table, row);
            const match = byKey.get(key);
            if (!match) {
                problems.push(`${table} ${key} is missing`);
                continue;
            }
            for (const [column, value] of Object.entries(row)) {
                if (!(column in match)) {
                    problems.push(`${table} ${key}: column ${column} is gone`);
                } else if (match[column] !== value) {
                    problems.push(`${table} ${key}: ${column} changed from ${JSON.stringify(value)} to ${JSON.stringify(match[column])}`);
                }
            }
        }
    }
    return problems;
}

/** Each pot's stored balance must equal the sum of its live transactions. */
export async function findWrongBalances(db: SQLiteDBConnection): Promise<string[]> {
    const result = await db.query(`
        SELECT a.id, a.balance, COALESCE(SUM(
            CASE t.type WHEN 'DEPOSIT' THEN t.amount WHEN 'EXPENSE' THEN -t.amount ELSE 0 END
        ), 0) AS expected
        FROM accounts a
        LEFT JOIN transactions t ON t.account_id = a.id AND t.deleted_at IS NULL
        GROUP BY a.id
    `);
    return (result.values ?? [])
        .filter((row) => row.balance !== row.expected)
        .map((row) => `account ${row.id}: balance ${row.balance}, transactions add up to ${row.expected}`);
}
