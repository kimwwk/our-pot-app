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

/** The live v2.1.1 app's migrations (frozen copies taken from tag v2.1.1), recorded the way its runner records them. */
async function runV2_1_1Migrations(db: NodeSQLiteConnection) {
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
}

/** The first start of the live v2.1.1 app, in the separate steps it took (seed.ts in tag v2.1.1). */
export async function firstStartOfV2_1_1(db: NodeSQLiteConnection) {
    await runV2_1_1Migrations(db);
    const now = '2026-11-20T08:15:30.123Z';
    await db.run('INSERT INTO accounts (id, name, emoji, currency, balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['POT', 'Our Pot', '🏠', 'CAD', 0, now, now]);
    await db.run('INSERT INTO members (id, account_id, name, role, is_kitty, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['KITTY', 'POT', 'The Pot', 'owner', 1, null, now, now]);
    for (const [name, icon, color] of [
        ['Groceries', '🛒', '#10B981'],
        ['Transport', '🚆', '#3B82F6'],
        ['Rent', '🏠', '#F59E0B'],
        ['Entertainment', '🎭', '#EC4899'],
        ['Utilities', '⚡', '#6366F1'],
        ['Dining Out', '🍽️', '#F43F5E'],
    ]) {
        await db.run('INSERT INTO categories (id, account_id, name, icon, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [name.toUpperCase(), 'POT', name, icon, color, now, now]);
    }
}

/** A database exactly as the live v2.1.1 app leaves it, with real-looking household data. */
export async function createV2_1_1Database(): Promise<NodeSQLiteConnection> {
    const db = await NodeSQLiteConnection.create();
    await runV2_1_1Migrations(db);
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
