/**
 * Upgrading keeps the owner's data.
 *
 * A phone on the live v2.1.1 app holds data in the v2.1.1 schema. Installing
 * a new build runs the current migrations over it on first start. These tests
 * build that v2.1.1 database (frozen schema + real-looking data), start the
 * current code on it, and check record by record that nothing was lost.
 *
 * If a future migration is meant to change existing data, this test will flag
 * it: make the expected change explicit here rather than loosening the check.
 */
import { createV2_1_1Database, V2_1_1 } from './helpers/databases';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { snapshot, findLostData, findWrongBalances } from './helpers/snapshot';
import { startApp, usePlatform, readSchema, silenceAppLogs, LATEST_MIGRATION, type Platform } from './helpers/app-start';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));

beforeEach(silenceAppLogs);

describe.each<Platform>(['android', 'web'])('upgrade from v2.1.1 (%s)', (platform) => {
    beforeEach(() => usePlatform(platform));

    it('keeps every record of every table unchanged', async () => {
        const db = await createV2_1_1Database();
        const before = await snapshot(db.asPlugin);

        await startApp(db.asPlugin);

        const after = await snapshot(db.asPlugin);
        expect(findLostData(before, after)).toEqual([]);
        for (const table of Object.keys(before)) {
            if (table === 'schema_migrations') continue;
            expect(after[table]).toHaveLength(before[table].length);
        }
    });

    it('keeps every pot balance equal to its transactions', async () => {
        const db = await createV2_1_1Database();

        await startApp(db.asPlugin);

        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
        const balances = await db.query('SELECT id, balance FROM accounts ORDER BY id');
        expect(balances.values).toEqual([
            { id: V2_1_1.homePot, balance: V2_1_1.homePotBalance },
            { id: V2_1_1.skiPot, balance: V2_1_1.skiPotBalance },
        ]);
    });

    it('records the latest migration and does not seed a second default pot', async () => {
        const db = await createV2_1_1Database();

        await startApp(db.asPlugin);

        const version = await db.query('SELECT MAX(version) AS v FROM schema_migrations');
        expect(version.values[0].v).toBe(LATEST_MIGRATION);
        const pots = await db.query('SELECT COUNT(*) AS n FROM accounts');
        expect(pots.values[0].n).toBe(2);
    });

    it('changes nothing when the app starts again after the upgrade', async () => {
        const db = await createV2_1_1Database();
        await startApp(db.asPlugin);
        const afterFirstStart = await snapshot(db.asPlugin);

        await startApp(db.asPlugin);

        expect(await snapshot(db.asPlugin)).toEqual(afterFirstStart);
    });

    it('ends with the same schema as a fresh install', async () => {
        // Catches edits to a migration that already shipped: phones that ran
        // the old version never run it again, so they would drift.
        const upgraded = await createV2_1_1Database();
        await startApp(upgraded.asPlugin);
        const fresh = await NodeSQLiteConnection.create();
        await startApp(fresh.asPlugin);

        expect(await readSchema(upgraded.asPlugin)).toEqual(await readSchema(fresh.asPlugin));
    });
});

describe('fresh install', () => {
    it('builds the same schema on Android and on the web', async () => {
        // Android runs migrations through a hand-written statement splitter;
        // a statement it drops or merges would only show up on phones.
        usePlatform('web');
        const web = await NodeSQLiteConnection.create();
        await startApp(web.asPlugin);
        usePlatform('android');
        const android = await NodeSQLiteConnection.create();
        await startApp(android.asPlugin);

        expect(await readSchema(android.asPlugin)).toEqual(await readSchema(web.asPlugin));
    });

    it('creates one default pot with its kitty and categories, and a zero balance', async () => {
        usePlatform('android');
        const db = await NodeSQLiteConnection.create();

        await startApp(db.asPlugin);

        const pots = await db.query('SELECT name, currency, balance FROM accounts');
        expect(pots.values).toEqual([{ name: 'Our Pot', currency: 'CAD', balance: 0 }]);
        const kitty = await db.query('SELECT COUNT(*) AS n FROM members WHERE is_kitty = 1');
        expect(kitty.values[0].n).toBe(1);
        const categories = await db.query('SELECT COUNT(*) AS n FROM categories');
        expect(categories.values[0].n).toBeGreaterThan(0);
    });
});
