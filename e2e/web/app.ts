/**
 * Open the web build and read its database.
 *
 * In the browser the app's SQLite runs inside the <jeep-sqlite> element, which
 * answers the same calls as the phone's native plugin.
 */
import { expect, type Page } from '@playwright/test';

export type Row = Record<string, unknown>;
const DATABASE = 'ourpot_db';
/** The tables that make up the user's ledger (everything except AI proposals). */
export const LEDGER_TABLES = ['accounts', 'members', 'categories', 'transactions'];

export async function openApp(page: Page) {
    await page.goto('/');
    await expect.poll(() => databaseIsReady(page), { timeout: 30_000, message: 'app database never became ready' }).toBe(true);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
}

async function databaseIsReady(page: Page) {
    try {
        const rows = await query(page, 'SELECT COUNT(*) AS n FROM accounts');
        return Number(rows[0]?.n) > 0;
    } catch {
        return false;
    }
}

export async function query(page: Page, statement: string, values: unknown[] = []): Promise<Row[]> {
    return page.evaluate(async ({ database, statement, values }) => {
        type JeepSqlite = HTMLElement & {
            query(options: { database: string; statement: string; values: unknown[] }): Promise<{ values?: Record<string, unknown>[] }>;
        };
        const element = document.querySelector('jeep-sqlite') as JeepSqlite | null;
        if (!element) throw new Error('jeep-sqlite is not on the page');
        const result = await element.query({ database, statement, values });
        return result.values ?? [];
    }, { database: DATABASE, statement, values });
}

/** Write straight into the app's database (its triggers keep the balance) and save it. */
export async function execute(page: Page, statements: string) {
    await page.evaluate(async ({ database, statements }) => {
        type JeepSqlite = HTMLElement & {
            execute(options: { database: string; statements: string; transaction: boolean }): Promise<unknown>;
            saveToStore(options: { database: string }): Promise<void>;
        };
        const element = document.querySelector('jeep-sqlite') as JeepSqlite;
        await element.execute({ database, statements, transaction: true });
        await element.saveToStore({ database });
    }, { database: DATABASE, statements });
}

export async function snapshot(page: Page, tables: string[]): Promise<Record<string, Row[]>> {
    const result: Record<string, Row[]> = {};
    for (const table of tables) {
        result[table] = await query(page, `SELECT * FROM ${table} ORDER BY rowid`);
    }
    return result;
}

export async function allTables(page: Page): Promise<string[]> {
    const rows = await query(page, `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`);
    return rows.map((row) => String(row.name));
}

/** Pots whose stored balance differs from the sum of their live transactions. */
export async function wrongBalances(page: Page): Promise<Row[]> {
    return query(page, `
        SELECT a.id, a.balance, COALESCE(SUM(
            CASE t.type WHEN 'DEPOSIT' THEN t.amount WHEN 'EXPENSE' THEN -t.amount ELSE 0 END
        ), 0) AS expected
        FROM accounts a
        LEFT JOIN transactions t ON t.account_id = a.id AND t.deleted_at IS NULL
        GROUP BY a.id
        HAVING a.balance != expected
    `);
}
