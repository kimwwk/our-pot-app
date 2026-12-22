/**
 * The very first start, and what is left when it is cut off.
 *
 * Android can rebuild or close the app seconds after an install, while it is still
 * setting up its database. Wherever that happens, the next start must end with the
 * same database as a first start that was not disturbed.
 *
 * Versions up to 2.1.1 set up the database in separate steps, so phones can hold a
 * half-done one. The next start must finish it without touching the user's records.
 */
import { createPot } from '@/lib/data/actions/createPot';
import { migrations } from '@/lib/data/migrations/migrate';
import { CategoryRepository } from '@/lib/data/repositories/CategoryRepository';
import { createV2_1_1Database, firstStartOfV2_1_1 } from './helpers/databases';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { findLostData, snapshot, USER_TABLES } from './helpers/snapshot';
import { LATEST_MIGRATION, readSchema, silenceAppLogs, startApp, usePlatform, type Platform } from './helpers/app-start';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));

beforeEach(() => {
    silenceAppLogs();
    jest.spyOn(console, 'error').mockImplementation(() => {}); // what the app logs when it is cut off
});

async function cleanFirstStart() {
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    return db;
}

/** The app is closed and opened again: a new connection to the same file. */
async function startAgain(db: NodeSQLiteConnection) {
    const next = await NodeSQLiteConnection.create(db.exportBytes());
    await startApp(next.asPlugin);
    return next;
}

/** Everything in the database, without what differs between two installs: ids and the time. */
async function contents(db: NodeSQLiteConnection) {
    const rows = async (sql: string) => (await db.query(sql)).values;
    return {
        schema: await readSchema(db.asPlugin),
        migrations: await rows('SELECT version, description FROM schema_migrations ORDER BY version'),
        pots: await rows('SELECT name, emoji, currency, balance, deleted_at FROM accounts'),
        members: await rows(`
            SELECT a.name AS pot, m.name, m.role, m.is_kitty, m.avatar_url, m.email, m.deleted_at,
                   m.created_at = a.created_at AS written_with_pot, m.updated_at = a.created_at AS unchanged
            FROM members m LEFT JOIN accounts a ON a.id = m.account_id ORDER BY m.rowid`),
        categories: await rows(`
            SELECT a.name AS pot, c.name, c.icon, c.color, c.deleted_at,
                   c.created_at = a.created_at AS written_with_pot, c.updated_at = a.created_at AS unchanged
            FROM categories c LEFT JOIN accounts a ON a.id = c.account_id ORDER BY c.rowid`),
        others: (await rows('SELECT (SELECT COUNT(*) FROM transactions) + (SELECT COUNT(*) FROM changesets) AS n'))[0].n,
    };
}

describe.each<Platform>(['android', 'web'])('a first start that is cut off (%s)', (platform) => {
    beforeEach(() => usePlatform(platform));

    /** Cut `firstStart` off after every one of its steps in turn, start the app again, and list where that went wrong. */
    async function stepsThatBreak(firstStart: (db: NodeSQLiteConnection) => Promise<void>) {
        const clean = await contents(await cleanFirstStart());
        const broken: string[] = [];
        let steps = 0;
        for (let finished = false; !finished; steps++) {
            const db = await NodeSQLiteConnection.create();
            db.closeAppAfter(steps);
            finished = await firstStart(db).then(() => true, () => false);
            try {
                expect(await contents(await startAgain(db))).toEqual(clean);
            } catch (error) {
                broken.push(`closed after step ${steps}: ${(error as Error).message.split('\n')[0]}`);
            }
        }
        return { steps, broken };
    }

    it('is finished by the next start, whichever step it was cut off after', async () => {
        const { steps, broken } = await stepsThatBreak((db) => startApp(db.asPlugin));

        expect(broken).toEqual([]);
        expect(steps).toBeGreaterThan(10);
    });

    it('is finished by the next start when v2.1.1 was cut off, whichever step it was cut off after', async () => {
        const { steps, broken } = await stepsThatBreak(firstStartOfV2_1_1);

        expect(broken).toEqual([]);
        expect(steps).toBeGreaterThan(10);
    });

    it('keeps every record when migration 2 ran on a phone with data but was never recorded', async () => {
        const db = await createV2_1_1Database();
        await db.run('DELETE FROM schema_migrations WHERE version = 2');
        const before = await snapshot(db.asPlugin, USER_TABLES);

        const after = await startAgain(db);

        expect(await snapshot(after.asPlugin, USER_TABLES)).toEqual(before);
        expect((await after.query('SELECT version FROM schema_migrations')).values).toEqual([{ version: 1 }, { version: 2 }]);
    });

    it('leaves nothing of a later migration that stops half way, so the next start can apply it', async () => {
        const db = await createV2_1_1Database();
        await startApp(db.asPlugin);
        const before = await snapshot(db.asPlugin);
        const schema = await readSchema(db.asPlugin);
        const addColumn = 'ALTER TABLE accounts ADD COLUMN later TEXT;';
        const later = { version: LATEST_MIGRATION + 1, description: 'A later migration', up: `${addColumn}\nINSERT INTO no_such_table (id) VALUES (1);` };
        migrations.push(later);
        try {
            await expect(startApp(db.asPlugin)).rejects.toThrow('no_such_table');
            expect(await snapshot(db.asPlugin)).toEqual(before);
            expect(await readSchema(db.asPlugin)).toEqual(schema);

            later.up = addColumn;
            const after = await snapshot((await startAgain(db)).asPlugin);

            expect(findLostData(before, after)).toEqual([]);
            expect(after.accounts[0]).toHaveProperty('later', null);
            expect(after.schema_migrations.at(-1)).toMatchObject({ version: later.version, description: later.description });
        } finally {
            migrations.pop();
        }
    });
});

describe('a pot left without some of its starting data, used since', () => {
    beforeEach(() => usePlatform('android'));

    /** v2.1.1 closed after `categories` of the six categories (-1: before "The Pot" member too). */
    async function cutOffPot(categories: number) {
        const db = await NodeSQLiteConnection.create();
        db.closeAppAfter(5 + 2 + categories);
        await expect(firstStartOfV2_1_1(db)).rejects.toThrow('The app was closed');
        return NodeSQLiteConnection.create(db.exportBytes());
    }

    const liveCategories = async (db: NodeSQLiteConnection) =>
        (await db.query('SELECT name FROM categories WHERE deleted_at IS NULL ORDER BY name')).values.map((row) => row.name);

    it('gets the missing rows, and no record the user made or removed is touched', async () => {
        const db = await cutOffPot(3); // Groceries, Transport and Rent
        const repo = new CategoryRepository(db.asPlugin);
        await repo.update('GROCERIES', { name: 'Food shop' });
        await repo.softDelete('RENT');
        await db.execute(`
            INSERT INTO members (id, account_id, name) VALUES ('KEN', 'POT', 'Ken');
            INSERT INTO categories (id, account_id, name) VALUES ('PETS', 'POT', 'Pets'), ('MY_BILLS', 'POT', 'utilities');
            INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, description, date)
            VALUES ('VET', 'POT', 'KEN', 'PETS', 'EXPENSE', 4200, 'Vet', '2026-11-25');
        `);
        const before = await snapshot(db.asPlugin);

        const after = await startAgain(db);

        expect(findLostData(before, await snapshot(after.asPlugin))).toEqual([]);
        // Rent stays removed, and there is no second "Utilities".
        expect(await liveCategories(after)).toEqual(['Dining Out', 'Entertainment', 'Food shop', 'Pets', 'Transport', 'utilities']);
        expect((await after.query('SELECT name FROM members')).values).toEqual([{ name: 'The Pot' }, { name: 'Ken' }]);
    });

    it('gets "The Pot" member and the categories when the user already added people', async () => {
        const db = await cutOffPot(-1);
        await db.run(`INSERT INTO members (id, account_id, name) VALUES ('KEN', 'POT', 'Ken')`);

        const after = await startAgain(db);

        expect((await after.query('SELECT name, is_kitty FROM members')).values).toEqual([{ name: 'Ken', is_kitty: 0 }, { name: 'The Pot', is_kitty: 1 }]);
        expect(await liveCategories(after)).toHaveLength(6);
    });

    it('is completed the same way when it was made with "Create New Pot"', async () => {
        const db = await cleanFirstStart();
        db.closeAppAfter(4); // the pot, "The Pot" member, Groceries and Transport
        await expect(createPot(db.asPlugin, { name: 'Ski Trip', emoji: '🎿', currency: 'EUR' })).rejects.toThrow('The app was closed');

        const { members, categories } = await contents(await startAgain(db));

        const inSkiTrip = members.concat(categories).filter((row) => row.pot === 'Ski Trip').map((row) => row.name);
        expect(inSkiTrip).toEqual(['The Pot', 'Groceries', 'Transport', 'Rent', 'Entertainment', 'Utilities', 'Dining Out']);
        expect(categories).toHaveLength(12);
    });

    it('is completed once: what the user renames or removes later does not come back', async () => {
        const db = await cutOffPot(3);
        await db.run(`INSERT INTO categories (id, account_id, name) VALUES ('MINE', 'POT', 'Utilities')`);
        const completed = await startAgain(db);
        const repo = new CategoryRepository(completed.asPlugin);
        await repo.update('MINE', { name: 'Bills' });
        for (const { id } of (await completed.query(`SELECT id FROM categories WHERE name IN ('Dining Out', 'Transport')`)).values) {
            await repo.softDelete(String(id));
        }
        const before = await snapshot(completed.asPlugin);

        expect(await snapshot((await startAgain(completed)).asPlugin)).toEqual(before);
        expect(await liveCategories(completed)).toEqual(['Bills', 'Entertainment', 'Groceries', 'Rent']);
    });
});

describe('a pot that is not a cut-off start is left exactly as it is', () => {
    beforeEach(() => usePlatform('android'));

    const changes: [string, (db: NodeSQLiteConnection) => Promise<unknown>][] = [
        ['a first start with nothing changed', async () => {}],
        ['every starting category removed', (db) => db.run(`UPDATE categories SET deleted_at = '2026-11-21'`)],
        ['starting categories renamed', (db) => new CategoryRepository(db.asPlugin).update('DINING OUT', { name: 'Restaurants' })],
        ['a second pot made in the app', (db) => createPot(db.asPlugin, { name: 'Ski Trip', emoji: '🎿', currency: 'EUR' })],
        ['a removed pot with nothing in it', (db) => db.run(`INSERT INTO accounts (id, name, deleted_at) VALUES ('OLD', 'Old pot', '2026-11-21')`)],
        ['"The Pot" member missing although the categories are there', (db) => db.run(`DELETE FROM members`)],
        ['"The Pot" member marked as removed', (db) => db.run(`UPDATE members SET deleted_at = '2026-11-21'`)],
        ['categories that are not the first ones of the list', (db) => db.run(`DELETE FROM categories WHERE name = 'Transport'`)],
    ];

    it.each(changes)('%s', async (_name, change) => {
        const db = await NodeSQLiteConnection.create();
        await firstStartOfV2_1_1(db);
        await change(db);
        const before = await snapshot(db.asPlugin);

        expect(await snapshot((await startAgain(db)).asPlugin)).toEqual(before);
    });

    it('a household that has used v2.1.1 for months', async () => {
        const db = await createV2_1_1Database();
        const before = await snapshot(db.asPlugin, USER_TABLES);

        expect(await snapshot((await startAgain(db)).asPlugin, USER_TABLES)).toEqual(before);
    });
});
