/**
 * Restoring a backup never destroys data by accident.
 *
 * Restore replaces everything on the phone, so a file that is not a good
 * backup must be refused before the current database is closed or replaced.
 * The SQLite plugin's own import is replaced by a spy here: these tests are
 * about what the app checks and in what order. The full round trip through
 * the real plugin is covered by the end-to-end tests.
 */
import type { SQLiteConnection } from '@capacitor-community/sqlite';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { createV2_1_1Database, V2_1_1 } from './helpers/databases';
import { readSchema, startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { snapshot, findLostData, findWrongBalances } from './helpers/snapshot';
import { makeBackupJson, toBytes, type BackupJson } from './helpers/backup-file';
import { importDatabase, validateBackupFile } from '@/lib/data/import/db-backup-importer';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));

let current: NodeSQLiteConnection;

beforeEach(async () => {
    silenceAppLogs();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    usePlatform('android');
    current = await createV2_1_1Database();
    await startApp(current.asPlugin);
    current.calls.length = 0;
});

/** The plugin calls importDatabase makes. `restored` is what the plugin would open after importing. */
function fakePlugin(restored?: NodeSQLiteConnection) {
    const plugin = {
        closeConnection: jest.fn(async () => {}),
        importFromJson: jest.fn(async () => ({ changes: { changes: 1 } })),
        createConnection: jest.fn(async () => restored?.asPlugin),
    };
    return { plugin, asConnection: plugin as unknown as SQLiteConnection };
}

async function validBackup(): Promise<BackupJson> {
    return makeBackupJson(current.asPlugin);
}

async function expectRefusedWithoutTouchingData(file: Uint8Array) {
    const before = await snapshot(current.asPlugin);
    const { plugin, asConnection } = fakePlugin();

    await expect(validateBackupFile(file)).rejects.toThrow();
    await expect(importDatabase(asConnection, current.asPlugin, file)).rejects.toThrow();

    expect(current.calls).not.toContain('close');
    expect(plugin.closeConnection).not.toHaveBeenCalled();
    expect(plugin.importFromJson).not.toHaveBeenCalled();
    expect(await snapshot(current.asPlugin)).toEqual(before);
}

describe('restoring a backup', () => {
    it('refuses an empty file without touching the current data', async () => {
        await expectRefusedWithoutTouchingData(new Uint8Array());
    });

    it('refuses a file of random bytes without touching the current data', async () => {
        await expectRefusedWithoutTouchingData(Uint8Array.from({ length: 512 }, (_, i) => (i * 37) % 256));
    });

    it('refuses a raw SQLite database file (not the app\'s backup format) without touching the current data', async () => {
        // Backups are named *.db, so picking an actual database file is an easy mistake.
        await expectRefusedWithoutTouchingData(current.exportBytes());
    });

    it('refuses unrelated JSON without touching the current data', async () => {
        await expectRefusedWithoutTouchingData(toBytes({ name: 'shopping list', items: ['milk'] }));
    });

    it('refuses a backup that was cut short without touching the current data', async () => {
        const json = JSON.stringify(await validBackup());
        await expectRefusedWithoutTouchingData(toBytes(json.slice(0, Math.floor(json.length / 2))));
    });

    it('refuses a backup missing one of the app\'s tables without touching the current data', async () => {
        const backup = await validBackup();
        backup.export.tables = backup.export.tables.filter((t) => t.name !== 'transactions');
        await expectRefusedWithoutTouchingData(toBytes(backup));
    });

    // KNOWN GAP: validateBackupFile only checks table names, so a backup whose
    // tables lack the columns the app needs is accepted and replaces the data.
    // When the importer checks columns, this starts passing: drop `.failing`.
    test.failing('refuses a backup whose tables lack the columns the app needs', async () => {
        const backup = await validBackup();
        for (const table of backup.export.tables) {
            if (table.name !== 'transactions') continue;
            const amount = table.schema.findIndex((c) => c.column === 'amount');
            table.schema.splice(amount, 1);
            table.values = table.values.map((row) => row.filter((_, i) => i !== amount));
        }
        await expectRefusedWithoutTouchingData(toBytes(backup));
    });

    it('accepts a good backup, replaces the data only after checking it, and fixes balances', async () => {
        const backup = await validBackup();
        const restored = await NodeSQLiteConnection.create(current.exportBytes());
        // The plugin's import fires the balance triggers again; the app must correct that.
        await restored.run('UPDATE accounts SET balance = balance * 2');
        const expected = await snapshot(current.asPlugin, ['members', 'categories', 'transactions', 'changesets', 'change_requests']);
        const { plugin, asConnection } = fakePlugin(restored);

        await importDatabase(asConnection, current.asPlugin, toBytes(backup));

        expect(current.calls).toContain('close');
        expect(plugin.importFromJson).toHaveBeenCalledWith(JSON.stringify(backup.export));
        expect(plugin.closeConnection.mock.invocationCallOrder[0]).toBeLessThan(plugin.importFromJson.mock.invocationCallOrder[0]);
        expect(findLostData(expected, await snapshot(restored.asPlugin))).toEqual([]);
        expect(await findWrongBalances(restored.asPlugin)).toEqual([]);
        const balances = await restored.query('SELECT balance FROM accounts WHERE id = ?', [V2_1_1.homePot]);
        expect(balances.values[0].balance).toBe(V2_1_1.homePotBalance);
    });

    it('makes the plugin import on a phone that has restored before', async () => {
        // The plugin skips the import if the database already has the backup's version
        // number, and an earlier restore sets it. The emulator test covers the real plugin.
        await current.run('PRAGMA user_version = 1');
        const restored = await NodeSQLiteConnection.create(current.exportBytes());
        const { plugin, asConnection } = fakePlugin(restored);

        await importDatabase(asConnection, current.asPlugin, toBytes(await validBackup()));

        expect(plugin.importFromJson).toHaveBeenCalled();
        await current.open();
        expect((await current.query('PRAGMA user_version')).values).toEqual([{ user_version: 0 }]);
    });

    it.each([
        ['nothing was imported', `INSERT INTO accounts (id, name) VALUES ('pot-made-after-the-backup', 'New Pot')`],
        ['a record is missing', `DELETE FROM transactions WHERE id = '${V2_1_1.penny}'`],
        ['a record is different', `UPDATE transactions SET amount = 2 WHERE id = '${V2_1_1.penny}'`],
        ['a record lost its note', `UPDATE transactions SET note = NULL WHERE note IS NOT NULL`],
    ])('does not say the backup is restored when %s, and leaves the balances right', async (_, differenceFromBackup) => {
        const backup = await validBackup();
        const opened = await NodeSQLiteConnection.create(current.exportBytes());
        await opened.run(differenceFromBackup);
        await opened.run('UPDATE accounts SET balance = balance * 2'); // the import fires the balance triggers
        const { asConnection } = fakePlugin(opened);

        await expect(importDatabase(asConnection, current.asPlugin, toBytes(backup))).rejects.toThrow('Failed to restore database');

        expect(await findWrongBalances(opened.asPlugin)).toEqual([]);
    });

    it('lets the app open, and restore again, after a second restore that was cut off before the rows were written', async () => {
        // The plugin sets the version number, drops the tables, creates them again as they
        // are in the backup and fills them, in separate steps. This is the state before the last.
        const backup = await validBackup();
        const expected = await snapshot(current.asPlugin, ['members', 'categories', 'transactions', 'changesets', 'change_requests']);
        const schema = await readSchema(current.asPlugin);
        const cutOff = await NodeSQLiteConnection.create(current.exportBytes());
        for (const { name } of [...backup.export.tables].reverse()) {
            await cutOff.run(`DELETE FROM ${name}`);
        }
        await cutOff.run('PRAGMA user_version = 1');
        const restored = await NodeSQLiteConnection.create(current.exportBytes());

        await startApp(cutOff.asPlugin);

        expect((await cutOff.query('SELECT name, balance FROM accounts')).values).toEqual([{ name: 'Our Pot', balance: 0 }]);
        expect((await cutOff.query('SELECT version FROM schema_migrations')).values).toEqual([{ version: 1 }, { version: 2 }]);
        expect(await readSchema(cutOff.asPlugin)).toEqual(schema);

        await importDatabase(fakePlugin(restored).asConnection, cutOff.asPlugin, toBytes(backup));
        expect(findLostData(expected, await snapshot(restored.asPlugin))).toEqual([]);
        await cutOff.open();
        expect((await cutOff.query('PRAGMA user_version')).values).toEqual([{ user_version: 0 }]);
    });
});
