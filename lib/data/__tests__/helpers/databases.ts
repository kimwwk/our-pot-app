/**
 * Databases in known states, for tests.
 */
import fs from 'fs';
import path from 'path';
import { NodeSQLiteConnection } from './node-sqlite';

const V2_1_1_DIR = path.join(__dirname, '..', 'fixtures', 'v2.1.1');

function readFixture(name: string): string {
    return fs.readFileSync(path.join(V2_1_1_DIR, name), 'utf8');
}

/**
 * A database exactly as the live v2.1.1 app leaves it: its two migrations
 * (frozen copies taken from tag v2.1.1), recorded the way its runner records
 * them, plus real-looking household data.
 */
export async function createV2_1_1Database(): Promise<NodeSQLiteConnection> {
    const db = await NodeSQLiteConnection.create();
    await db.run(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at TEXT NOT NULL DEFAULT (datetime('now')),
            description TEXT
        )
    `);
    await db.execute(readFixture('001_initial_schema.sql'));
    await db.run('INSERT INTO schema_migrations (version, description) VALUES (?, ?)',
        [1, 'Initial Schema - includes accounts, members, transactions, categories, changesets']);
    await db.execute(readFixture('002_add_note_to_transactions.sql'));
    await db.run('INSERT INTO schema_migrations (version, description) VALUES (?, ?)',
        [2, 'Add note column to transactions table (BUG-005)']);
    await db.execute(readFixture('data.sql'));
    db.calls.length = 0;
    return db;
}

/** Ids from fixtures/v2.1.1/data.sql that tests refer to. */
export const V2_1_1 = {
    homePot: '01KGJE82ZRTF32VEDN8F4377TS',
    skiPot: '01KGT5EFQ7KCQ7A7CGCVEYFC2F',
    homeKitty: '01KH1WMWEPJPMTVGZFMT2J9JAP',
    kim: '01KH9KV965X0250K2ZKNNXGD3V',
    groceries: '01KJG7V8VGZYEFCXYBCEKBEAVE',
    traderJoes: '01KMXFV866X0KYGBRDK0SCRNWV',
    penny: '01KNWCMV4281HAJFHEVJGRWZC0',
    /** Balances in cents, worked out by hand from data.sql. */
    homePotBalance: 100000 - (8743 + 250000 + 1999 + 3450 + 1 + 4200 + 6500 + 12000 + 2350),
    skiPotBalance: 80000 - (35500 + 4275),
};
