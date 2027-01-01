/**
 * Restoring a backup does exactly what it says, or changes nothing.
 *
 * A file that is not a good backup is refused before anything is touched. Whatever happens
 * during a restore, the next start has all of the old data or all of the restored data, with
 * right balances. The last restore can be undone.
 *
 * The emulator tests do this on the real database and file plugins.
 */
import { getDatabaseStats } from '@/lib/data/export/db-backup-exporter';
import { describeBackup, readBackupFile, RestoreError } from '@/lib/data/import/backup-file';
import { previewSafetyCopy, restoreBackup, undoLastRestore } from '@/lib/data/import/db-backup-importer';
import { loadSafetyCopy } from '@/lib/data/import/safety-copy';
import { migrations } from '@/lib/data/migrations/migrate';
import { silenceAppLogs, startApp, usePlatform, LATEST_MIGRATION } from './helpers/app-start';
import { makeBackupJson, toBytes, type BackupJson } from './helpers/backup-file';
import { createV2_1_1Database, firstStartOfV2_1_1, V2_1_1 } from './helpers/databases';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { Directory, Encoding, Filesystem, phoneFiles } from './helpers/phone-files';
import { findLostData, findWrongBalances, snapshot, USER_TABLES } from './helpers/snapshot';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
jest.mock('@capacitor/filesystem', () => jest.requireActual('./helpers/phone-files'));

beforeEach(() => {
    silenceAppLogs();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    usePlatform('android');
    phoneFiles.reset();
});

afterEach(() => jest.restoreAllMocks());

const userData = (db: NodeSQLiteConnection) => snapshot(db.asPlugin, USER_TABLES);
const restoreFile = async (db: NodeSQLiteConnection, file: Uint8Array) => restoreBackup(db.asPlugin, readBackupFile(file));

async function addExpense(db: NodeSQLiteConnection, id: string, amount: number) {
    await db.run(`
        INSERT INTO transactions (id, account_id, member_id, type, amount, description, date)
        SELECT ?, a.id, m.id, 'EXPENSE', ?, 'Added by hand', '2026-12-01' FROM accounts a JOIN members m ON m.account_id = a.id LIMIT 1
    `, [id, amount]);
}

/** A phone with a pot of its own, which is in none of the backups. */
async function thisPhone(): Promise<NodeSQLiteConnection> {
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    await addExpense(db, 'ON-THIS-PHONE', 1500);
    phoneFiles.usedBy(db);
    db.calls.length = 0;
    return db;
}

/** A household's phone, with enough expenses to need several INSERTs. */
async function otherPhone(): Promise<NodeSQLiteConnection> {
    const db = await createV2_1_1Database();
    await startApp(db.asPlugin);
    for (let i = 0; i < 120; i++) await addExpense(db, `MANY-${i}`, i + 1);
    return db;
}

const backupOf = async (db: NodeSQLiteConnection) => toBytes(await makeBackupJson(db.asPlugin));

/** The app is closed and opened again: a new connection to the same database, and the same files. */
async function startAgain(db: NodeSQLiteConnection): Promise<NodeSQLiteConnection> {
    const next = await NodeSQLiteConnection.create(db.exportBytes());
    phoneFiles.usedBy(next);
    await startApp(next.asPlugin);
    return next;
}

describe('a file that cannot be restored completely', () => {
    const NOT_A_BACKUP = 'This file is not an Our Pot backup.';
    const CUT_SHORT = 'This backup file is damaged or was cut short.';
    const NEWER = 'This backup was made by a newer version of Our Pot, so update the app first.';
    const INCOMPLETE = 'This backup is incomplete: some of the data Our Pot needs is missing.';
    const DAMAGED = "This backup is damaged: some of its records can't be read.";

    /** A change to a good backup, made with the table and column names in it. */
    type Change = (table: (name: string) => BackupJson['export']['tables'][number], backup: BackupJson) => void;

    const edited = (change: Change) => async (db: NodeSQLiteConnection) => {
        const backup = await makeBackupJson(db.asPlugin);
        change((name) => backup.export.tables.find((table) => table.name === name)!, backup);
        return toBytes(backup);
    };
    const removeColumn = (name: string, column: string): Change => (table) => {
        const index = table(name).schema.findIndex((entry) => entry.column === column);
        table(name).schema.splice(index, 1);
        table(name).values.forEach((row) => row.splice(index, 1));
    };
    const setValue = (name: string, column: string, value: unknown): Change => (table) => {
        table(name).values[1][table(name).schema.findIndex((entry) => entry.column === column)] = value;
    };

    const files: [string, string, (db: NodeSQLiteConnection) => Promise<Uint8Array>][] = [
        ['an empty file', NOT_A_BACKUP, async () => new Uint8Array()],
        ['random bytes', NOT_A_BACKUP, async () => Uint8Array.from({ length: 512 }, (_, i) => (i * 37) % 256)],
        // Backups are named *.db, so picking an actual database file is an easy mistake.
        ['a raw SQLite database', NOT_A_BACKUP, async (db) => db.exportBytes()],
        ['unrelated JSON', NOT_A_BACKUP, async () => toBytes({ name: 'shopping list', items: ['milk'] })],
        ['the text "null"', NOT_A_BACKUP, async () => toBytes('null')],
        ["another app's backup", NOT_A_BACKUP, async () => toBytes({ export: { tables: [{ name: 'notes', schema: [], values: [] }, null] } })],
        ['a backup that was cut short', CUT_SHORT, async (db) => (await backupOf(db)).slice(0, 5000)],
        ['a backup with a later migration', NEWER, edited((table) => table('schema_migrations').values.push([LATEST_MIGRATION + 1, '2027-01-01', 'Later']))],
        ['a backup with a column this version does not know', NEWER, edited((table) => {
            table('members').schema.push({ column: 'nickname', value: 'TEXT' });
            table('members').values.forEach((row) => row.push('K'));
        })],
        ['a backup without one of the tables', INCOMPLETE, edited((_, backup) => {
            backup.export.tables = backup.export.tables.filter((table) => table.name !== 'transactions');
        })],
        ['a backup without a column the app needs', INCOMPLETE, edited(removeColumn('transactions', 'amount'))],
        ['a backup without a column it should have by its version', INCOMPLETE, edited(removeColumn('transactions', 'note'))],
        ['a backup without a pot', INCOMPLETE, edited((_, backup) => {
            for (const table of backup.export.tables) if (USER_TABLES.includes(table.name)) table.values = [];
        })],
        ['a backup with only removed pots', INCOMPLETE, edited((table) => {
            const index = table('accounts').schema.findIndex((entry) => entry.column === 'deleted_at');
            table('accounts').values.forEach((row) => { row[index] = '2026-12-01'; });
        })],
        ['a record with a value missing', DAMAGED, edited((table) => table('transactions').values[1].pop())],
        ['a record that is not a list', DAMAGED, edited((table) => { (table('transactions').values as unknown[])[1] = 'x'; })],
        ['a table without columns', DAMAGED, edited((table) => { delete (table('members') as { schema?: unknown }).schema; })],
        ['an empty value the app needs', DAMAGED, edited(setValue('members', 'is_kitty', null))],
        ['an amount that is not a number', DAMAGED, edited(setValue('transactions', 'amount', '12.50'))],
        ['a transaction that is neither money in nor out', DAMAGED, edited(setValue('transactions', 'type', 'TRANSFER'))],
        ['a transaction of a member who is not there', DAMAGED, edited(setValue('transactions', 'member_id', 'NOBODY'))],
        ['the same record twice', DAMAGED, edited((table) => table('members').values.push([...table('members').values[0]]))],
    ];

    it.each(files)('%s is refused with a plain sentence, and nothing is touched', async (_name, sentence, makeFile) => {
        const file = await makeFile(await otherPhone());
        const db = await thisPhone();
        const before = await snapshot(db.asPlugin);
        db.calls.length = 0;

        await expect(restoreFile(db, file)).rejects.toThrow(new RestoreError(sentence));

        expect(db.calls.filter((call) => !call.startsWith('query: '))).toEqual([]);
        expect(phoneFiles.paths()).toEqual([]);
        expect(await snapshot(db.asPlugin)).toEqual(before);
    });
});

describe('a good backup', () => {
    it('replaces the data with exactly what is in it', async () => {
        const other = await otherPhone();
        const db = await thisPhone();
        const migrationsBefore = await snapshot(db.asPlugin, ['schema_migrations']);

        await restoreFile(db, await backupOf(other));

        expect(await userData(db)).toEqual(await userData(other));
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
        expect(await snapshot(db.asPlugin, ['schema_migrations'])).toEqual(migrationsBefore);
        const restarted = await startAgain(db);
        expect(await userData(restarted)).toEqual(await userData(other));
    });

    it('is restored on a phone that an earlier version restored a backup on', async () => {
        const other = await otherPhone();
        const db = await thisPhone();
        await db.run('PRAGMA user_version = 1'); // what the plugin's import leaves
        expect(await loadSafetyCopy(db.asPlugin)).toBeNull();

        await restoreFile(db, await backupOf(other));

        expect(await userData(db)).toEqual(await userData(other));
    });

    it('with wrong balances, as versions up to 2.1.1 could leave, gets right ones', async () => {
        const other = await otherPhone();
        const right = await userData(other);
        await other.run('UPDATE accounts SET balance = balance * 2 + 1');
        const db = await thisPhone();

        await restoreFile(db, await backupOf(other));

        expect(await userData(db)).toEqual(right);
        const ski = await db.query('SELECT balance FROM accounts WHERE id = ?', [V2_1_1.skiPot]);
        expect(ski.values).toEqual([{ balance: V2_1_1.skiPotBalance }]);
    });

    it.each(migrations.map((migration) => migration.version))('made after migration %i was the last one can be restored', async (version) => {
        // If this fails for a new migration, list the columns it adds in its addedColumns.
        const later = migrations.splice(migrations.findIndex((migration) => migration.version === version) + 1);
        let other: NodeSQLiteConnection;
        try {
            other = await NodeSQLiteConnection.create();
            await startApp(other.asPlugin);
            await addExpense(other, 'OLD', 4200);
        } finally {
            migrations.push(...later);
        }
        const db = await thisPhone();

        await restoreFile(db, await backupOf(other));

        expect(findLostData(await userData(other), await userData(db))).toEqual([]);
        expect((await db.query('SELECT id FROM transactions')).values).toEqual([{ id: 'OLD' }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('is restored when a text in it is the word "null", which the plugin writes as an empty value', async () => {
        const other = await otherPhone();
        await other.run(`UPDATE transactions SET description = 'null' WHERE id = 'MANY-1'`);
        await other.run(`UPDATE members SET name = 'null' WHERE id = ?`, [V2_1_1.kim]);
        const db = await thisPhone();

        await restoreFile(db, await backupOf(other));

        expect(await userData(db)).toEqual(await userData(other));
    });

    it('is restored with both members when two in one pot have the same name', async () => {
        const other = await otherPhone();
        await other.run(`UPDATE members SET name = 'kim' WHERE name = 'Alex O''Brien'`);
        const db = await thisPhone();

        await restoreFile(db, await backupOf(other));

        expect(await userData(db)).toEqual(await userData(other));
        const names = await db.query('SELECT name FROM members WHERE account_id = ? AND deleted_at IS NULL ORDER BY name', [V2_1_1.homePot]);
        expect(names.values.map(({ name }) => name)).toEqual(['Kim', 'The Pot', 'kim']);
    });

    it('is described by what the user will see: removed records are not counted', async () => {
        const other = await otherPhone();
        const live = async (table: string) => (await other.query(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL`)).values[0].n;
        const all = async (table: string) => (await other.query(`SELECT COUNT(*) AS n FROM ${table}`)).values[0].n;
        await other.run(`UPDATE transactions SET date = '1999-01-01', deleted_at = '2026-12-01' WHERE id = 'MANY-0'`);
        const [dates] = (await other.query('SELECT MIN(date) AS first, MAX(date) AS last FROM transactions WHERE deleted_at IS NULL')).values;

        const contents = describeBackup(readBackupFile(await backupOf(other)));

        expect(contents).toEqual({
            transactionCount: await live('transactions'),
            accountCount: await live('accounts'),
            memberCount: 3,
            categoryCount: await live('categories'),
            oldestTransaction: dates.first,
            newestTransaction: dates.last,
        });
        expect(contents.transactionCount).toBeLessThan(Number(await all('transactions')));
        expect(contents.oldestTransaction).not.toBe('1999-01-01');
    });

    it('has the same number of members on the Backup and the Restore screen: the people, without The Pot', async () => {
        const other = await otherPhone();
        const members = (await other.query('SELECT name FROM members WHERE deleted_at IS NULL ORDER BY name')).values.map(({ name }) => name);
        expect(members).toEqual(["Alex O'Brien", 'Kim', 'Kim', 'The Pot', 'The Pot']); // two pots

        expect((await getDatabaseStats(other.asPlugin)).memberCount).toBe(3);
        expect(describeBackup(readBackupFile(await backupOf(other))).memberCount).toBe(3);
    });
});

describe('a restore that fails', () => {
    /** Restores one backup so there is something to undo, then expects the next restore to change nothing. */
    async function expectNothingChanged(db: NodeSQLiteConnection, sentence: string, breakIt: () => void) {
        const original = await userData(db);
        await restoreFile(db, await backupOf(await otherPhone()));
        await addExpense(db, 'AFTER-RESTORE', 700);
        const before = await userData(db);
        const another = await backupOf(await thisPhone());
        phoneFiles.usedBy(db);

        breakIt();
        await expect(restoreFile(db, another)).rejects.toThrow(new RestoreError(sentence));

        jest.restoreAllMocks();
        expect(await userData(db)).toEqual(before);
        expect(phoneFiles.paths()).toHaveLength(1);
        await undoLastRestore(db.asPlugin);
        expect(await userData(db)).toEqual(original);
    }
    const NO_SAFETY_COPY = "A safety copy of your current data couldn't be saved. Is the phone's storage full?";
    const NOT_RESTORED = "The data couldn't be restored.";

    it('because the safety copy cannot be saved changes nothing', async () => {
        await expectNothingChanged(await thisPhone(), NO_SAFETY_COPY, () => {
            jest.spyOn(Filesystem, 'writeFile').mockRejectedValue(new Error('No space left on device'));
        });
    });

    it('because the safety copy is not what was written changes nothing', async () => {
        const write = Filesystem.writeFile;
        await expectNothingChanged(await thisPhone(), NO_SAFETY_COPY, () => {
            jest.spyOn(Filesystem, 'writeFile').mockImplementation((options) => write({ ...options, data: options.data.slice(0, -1) }));
        });
    });

    it('because the older safety copy cannot be read changes nothing, and does not delete that copy', async () => {
        const db = await thisPhone();
        const unreadable = "The older data saved for undo can't be read, so you can't undo now. Closing the app and opening it again may help.";
        await expectNothingChanged(db, unreadable, () => {
            jest.spyOn(Filesystem, 'readFile').mockRejectedValue(new Error("'readFile' failed with: I/O error"));
        });

        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(Filesystem, 'readFile').mockRejectedValue(new Error("'readFile' failed with: I/O error"));
        expect(await previewSafetyCopy(db.asPlugin)).toEqual({ savedAt: null, stays: false });
    });

    it('because the database refuses a record changes nothing', async () => {
        const db = await thisPhone();
        const executeSet = db.executeSet.bind(db);
        await expectNothingChanged(db, NOT_RESTORED, () => {
            jest.spyOn(db, 'executeSet').mockImplementation((set) => executeSet([...set, { statement: 'INSERT INTO accounts (id) VALUES (NULL)' }]));
        });
    });

    it('because the database does not hold what is in the backup puts the old data back', async () => {
        const db = await thisPhone();
        const executeSet = db.executeSet.bind(db);
        await expectNothingChanged(db, NOT_RESTORED, () => {
            jest.spyOn(db, 'executeSet').mockImplementationOnce((set) => executeSet([...set, { statement: 'UPDATE transactions SET amount = amount + 1' }]));
        });
    });
});

describe('undoing the last restore', () => {
    it('brings back the data from before it, and can itself be undone', async () => {
        const other = await otherPhone();
        const db = await thisPhone();
        const original = await userData(db);
        const before = new Date().toISOString();
        await restoreFile(db, await backupOf(other));
        expect((await loadSafetyCopy(db.asPlugin))!.savedAt >= before).toBe(true);
        await addExpense(db, 'AFTER-RESTORE', 700);
        const afterRestore = await userData(db);

        await undoLastRestore(db.asPlugin);
        expect(await userData(db)).toEqual(original);

        await undoLastRestore(db.asPlugin);
        expect(await userData(db)).toEqual(afterRestore);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
        expect(phoneFiles.paths()).toHaveLength(1);
    });

    it('needs no second copy of the backup in the safety copy', async () => {
        const db = await thisPhone();
        await restoreFile(db, await backupOf(await otherPhone()));

        const [content] = [...phoneFiles.save().values()];
        expect(content).toContain('ON-THIS-PHONE');
        expect(content).not.toContain('MANY-1');
    });

    it('still goes back to the user\'s own data after trying one backup after another', async () => {
        const db = await thisPhone();
        const original = await userData(db);
        const first = await backupOf(await otherPhone());
        const second = await backupOf(await createV2_1_1Database());

        for (const file of [first, first, second]) {
            await restoreFile(db, file);
            expect(phoneFiles.paths()).toHaveLength(1);
        }
        await undoLastRestore(db.asPlugin);

        expect(await userData(db)).toEqual(original);
    });

    it.each([
        ['an expense was added', (db: NodeSQLiteConnection) => addExpense(db, 'AFTER-RESTORE', 700)],
        ['a note was written, in a column the old backup does not have', (db: NodeSQLiteConnection) => db.run(`UPDATE transactions SET note = 'Mine'`)],
    ])('goes back to the restored data when the user worked on it: %s', async (_name, work) => {
        const db = await thisPhone();
        const backup = await makeBackupJson((await otherPhone()).asPlugin);
        const table = (name: string) => backup.export.tables.find((candidate) => candidate.name === name)!;
        table('schema_migrations').values.pop();
        const note = table('transactions').schema.findIndex((entry) => entry.column === 'note');
        table('transactions').schema.splice(note, 1);
        table('transactions').values.forEach((row) => row.splice(note, 1));
        await restoreFile(db, toBytes(backup));
        await work(db);
        const worked = await userData(db);

        await restoreFile(db, await backupOf(await createV2_1_1Database()));
        await undoLastRestore(db.asPlugin);

        expect(await userData(db)).toEqual(worked);
    });

    it('works after an app update that adds a column', async () => {
        const db = await thisPhone();
        const original = await userData(db);
        await restoreFile(db, await backupOf(await otherPhone()));
        migrations.push({ version: LATEST_MIGRATION + 1, description: 'Later', up: `ALTER TABLE members ADD COLUMN later TEXT DEFAULT 'x';` });
        try {
            const updated = await startAgain(db);
            await undoLastRestore(updated.asPlugin);

            expect(findLostData(original, await userData(updated))).toEqual([]);
        } finally {
            migrations.pop();
        }
    });

    it('is not offered when nothing was restored', async () => {
        const db = await thisPhone();
        expect(await loadSafetyCopy(db.asPlugin)).toBeNull();
        expect(await previewSafetyCopy(db.asPlugin)).toBeNull();
        await expect(undoLastRestore(db.asPlugin)).rejects.toThrow(RestoreError);
    });

    it.each([
        // Android leaves the safety copy out when it moves the app to another phone.
        ['is missing', async () => phoneFiles.reset()],
        ['is not valid JSON', async () => {
            const [path] = phoneFiles.paths();
            await Filesystem.writeFile({ path, data: '{"savedAt":', directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
        }],
    ])('is not offered when the safety copy %s, and the next restore makes a new one', async (_name, lose) => {
        const db = await thisPhone();
        await restoreFile(db, await backupOf(await otherPhone()));
        const restored = await userData(db);
        await lose();

        const newPhone = await startAgain(db);
        expect(await userData(newPhone)).toEqual(restored);
        expect(await findWrongBalances(newPhone.asPlugin)).toEqual([]);
        expect(await previewSafetyCopy(newPhone.asPlugin)).toBeNull();

        await restoreFile(newPhone, await backupOf(await createV2_1_1Database()));
        expect(phoneFiles.paths()).toHaveLength(1);
        await undoLastRestore(newPhone.asPlugin);
        expect(await userData(newPhone)).toEqual(restored);
    });
});

describe('an older safety copy that cannot be read, when the user chose to lose it', () => {
    const readFile = Filesystem.readFile;

    it.each([
        ['still cannot be read', true],
        ['can be read again', false],
    ])('is deleted, and undo goes back to the data that was on the phone: it %s', async (_name, broken) => {
        const db = await thisPhone();
        await restoreFile(db, await backupOf(await otherPhone())); // nothing changes after it, so a readable copy would stay
        const now = await userData(db);
        const [older] = phoneFiles.paths();
        if (broken) {
            jest.spyOn(Filesystem, 'readFile').mockImplementation(async (file) => {
                if (file.path === older) throw new Error("'readFile' failed with: I/O error");
                return readFile(file);
            });
        }

        await restoreBackup(db.asPlugin, readBackupFile(await backupOf(await createV2_1_1Database())), true);

        expect(await userData(db)).not.toEqual(now);
        expect(phoneFiles.paths()).toHaveLength(1);
        expect(phoneFiles.paths()).not.toContain(older);
        await undoLastRestore(db.asPlugin);
        expect(await userData(db)).toEqual(now);
    });
});

describe('what the user is told about the older safety copy before another restore', () => {
    /** A phone whose first start was cut off in version 2.1.1: the next start adds what is missing. */
    async function cutOffPhone() {
        const db = await NodeSQLiteConnection.create();
        db.closeAppAfter(9);
        await expect(firstStartOfV2_1_1(db)).rejects.toThrow('The app was closed');
        return NodeSQLiteConnection.create(db.exportBytes());
    }

    const cases: [string, boolean, () => Promise<NodeSQLiteConnection>, (db: NodeSQLiteConnection) => Promise<NodeSQLiteConnection>][] = [
        ['nothing changed', true, otherPhone, async (db) => db],
        ['the app was only started again', true, otherPhone, startAgain],
        ['an expense was added', false, otherPhone, async (db) => { await addExpense(db, 'AFTER-RESTORE', 700); return db; }],
        ['a name was changed', false, otherPhone, async (db) => { await db.run(`UPDATE members SET name = 'Kimmy' WHERE id = ?`, [V2_1_1.kim]); return db; }],
        ['the last restore was undone', false, otherPhone, async (db) => { await undoLastRestore(db.asPlugin); return db; }],
        ['the next start added missing starting data', false, cutOffPhone, startAgain],
    ];

    it.each(cases)('since the last restore %s: it stays is %s, and that is what happens', async (_name, stays, backupFrom, work) => {
        const phone = await thisPhone();
        await restoreFile(phone, await backupOf(await backupFrom()));
        const db = await work(phone);
        const older = (await loadSafetyCopy(db.asPlugin))!;
        const now = await userData(db);

        expect(await previewSafetyCopy(db.asPlugin)).toEqual({ savedAt: older.savedAt, stays });

        await restoreFile(db, await backupOf(await createV2_1_1Database()));
        const copy = (await loadSafetyCopy(db.asPlugin))!;
        if (stays) expect(copy).toMatchObject({ savedAt: older.savedAt, tables: older.tables });
        await undoLastRestore(db.asPlugin);
        if (!stays) expect(await userData(db)).toEqual(now);
    });
});

describe('when Android closes the app in the middle', () => {
    /**
     * Close the app after every step of `work` in turn and start it again. Each time the phone
     * must have all of the data from before or all of the data from after, and undo must go
     * back to what belongs to it.
     */
    async function cutOffEverywhere(start: () => Promise<NodeSQLiteConnection>, work: (db: NodeSQLiteConnection) => Promise<void>) {
        const readState = async (db: NodeSQLiteConnection) => {
            const data = await userData(db);
            const wrongBalances = await findWrongBalances(db.asPlugin);
            await undoLastRestore(db.asPlugin);
            return { data, wrongBalances, undone: await userData(db), copies: phoneFiles.paths().length };
        };
        const ready = await start();
        const bytes = ready.exportBytes();
        const files = phoneFiles.save();
        const reopen = async () => {
            phoneFiles.reset(files);
            return startAgain(await NodeSQLiteConnection.create(bytes));
        };

        const before = await readState(await reopen());
        const done = await reopen();
        await work(done);
        const after = await readState(done);
        expect(after.data).not.toEqual(before.data);

        const results = { before: 0, after: 0, mixed: [] as number[] };
        for (let steps = 0, finished = false; !finished; steps++) {
            const db = await reopen();
            db.closeAppAfter(steps);
            finished = await work(db).then(() => true, () => false);

            const state = JSON.stringify(await readState(await startAgain(db)));
            if (state === JSON.stringify(before)) results.before++;
            else if (state === JSON.stringify(after)) results.after++;
            else results.mixed.push(steps);
        }
        return { results, before, after };
    }

    /** A phone on which one backup was restored and used since, so there is already a safety copy. */
    async function restoredBefore() {
        const db = await thisPhone();
        await restoreFile(db, await backupOf(await createV2_1_1Database()));
        await addExpense(db, 'AFTER-RESTORE', 700);
        return db;
    }

    it('a restore ends with all of the old data or all of the restored data', async () => {
        const other = await otherPhone();
        const file = await backupOf(other);

        const { results, before, after } = await cutOffEverywhere(restoredBefore, (db) => restoreFile(db, file));

        expect(results.mixed).toEqual([]);
        expect(results.before).toBeGreaterThan(10);
        expect(results.after).toBeGreaterThan(1);
        expect(after.data).toEqual(await userData(other));
        expect(after.undone).toEqual(before.data);
        expect([before.wrongBalances, after.wrongBalances]).toEqual([[], []]);
        expect([before.copies, after.copies]).toEqual([1, 1]);
    });

    it('an undo ends with all of the restored data or all of the data from before', async () => {
        const { results, before, after } = await cutOffEverywhere(restoredBefore, (db) => undoLastRestore(db.asPlugin));

        expect(results.mixed).toEqual([]);
        expect(results.before).toBeGreaterThan(10);
        expect(results.after).toBeGreaterThan(1);
        expect(after.data).toEqual(before.undone);
        expect(after.undone).toEqual(before.data);
        expect([before.wrongBalances, after.wrongBalances]).toEqual([[], []]);
    });
});
