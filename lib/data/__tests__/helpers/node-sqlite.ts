/**
 * A real SQLite database for tests, shaped like the parts of
 * @capacitor-community/sqlite's SQLiteDBConnection that the app uses.
 *
 * The engine is sql.js (the same SQLite build the web app runs through
 * jeep-sqlite), so SQL, triggers and constraints behave like on a phone.
 * Plugin behaviour that the app relies on is copied on purpose:
 * - foreign keys are ON once the database is open (the plugin does this on open);
 * - `undefined` bind values become NULL (the Capacitor bridge serialises them that way);
 * - run/execute/executeSet wrap their work in a transaction by default and
 *   roll everything back when one statement fails;
 * - executeSet compiles one statement per entry and ignores anything after the
 *   first `;`, like Android does.
 */
import fs from 'fs';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';

type BindValue = SqlValue | boolean | undefined;
export type Row = Record<string, SqlValue>;

let sqlJsPromise: ReturnType<typeof initSqlJs> | null = null;

function loadSqlJs() {
    if (!sqlJsPromise) {
        const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
        sqlJsPromise = initSqlJs({ wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer });
    }
    return sqlJsPromise;
}

function toBindValues(values: BindValue[] = []): SqlValue[] {
    return values.map((value) => {
        if (value === undefined) return null;
        if (typeof value === 'boolean') return value ? 1 : 0;
        return value;
    });
}

function isTransactionControl(statement: string): boolean {
    return /^\s*(BEGIN|COMMIT|END|ROLLBACK)\b/i.test(statement);
}

export class NodeSQLiteConnection {
    private db: Database;
    private isOpen = false;
    private stepsUntilAppCloses = Infinity;
    /** Every method call, in order. Lets tests prove that nothing touched the database. */
    readonly calls: string[] = [];

    private constructor(db: Database) {
        this.db = db;
    }

    static async create(bytes?: Uint8Array): Promise<NodeSQLiteConnection> {
        const SQL = await loadSqlJs();
        const connection = new NodeSQLiteConnection(new SQL.Database(bytes));
        await connection.open();
        connection.calls.length = 0;
        return connection;
    }

    /** The connection typed as the plugin's connection, for app code. */
    get asPlugin(): SQLiteDBConnection {
        return this as unknown as SQLiteDBConnection;
    }

    /** Raw database bytes, for copying a database. */
    exportBytes(): Uint8Array {
        return this.db.export();
    }

    /**
     * Act as if Android closes the app once `steps` more statements have run: nothing
     * after them runs, and a transaction that is still open is lost. To start the app
     * again, make a new connection from exportBytes(). With phoneFiles.usedBy(connection)
     * writing and deleting files are steps too.
     */
    closeAppAfter(steps: number) {
        this.stepsUntilAppCloses = steps;
    }

    async open(): Promise<void> {
        this.calls.push('open');
        this.db.run('PRAGMA foreign_keys = ON');
        this.isOpen = true;
    }

    async close(): Promise<void> {
        this.calls.push('close');
        this.isOpen = false;
    }

    async isDBOpen(): Promise<{ result: boolean }> {
        return { result: this.isOpen };
    }

    async query(statement: string, values: BindValue[] = []): Promise<{ values: Row[] }> {
        this.calls.push(`query: ${statement.trim().split('\n')[0]}`);
        this.assertOpen();
        this.assertAppRuns();
        const stmt = this.db.prepare(statement);
        try {
            stmt.bind(toBindValues(values));
            const rows: Row[] = [];
            while (stmt.step()) rows.push(stmt.getAsObject() as Row);
            return { values: rows };
        } finally {
            stmt.free();
        }
    }

    async run(statement: string, values: BindValue[] = [], transaction = true) {
        this.calls.push(`run: ${statement.trim().split('\n')[0]}`);
        this.assertOpen();
        const wrap = transaction && !isTransactionControl(statement);
        return this.inTransaction(wrap, () => this.runOne(statement, values));
    }

    async execute(statements: string, transaction = true) {
        this.calls.push('execute');
        this.assertOpen();
        return this.inTransaction(transaction, () => {
            this.countStep();
            this.db.exec(statements);
            return { changes: this.db.getRowsModified(), lastId: this.lastId() };
        });
    }

    async executeSet(set: { statement: string; values?: BindValue[] }[], transaction = true) {
        this.calls.push(`executeSet: ${set.length} statements`);
        this.assertOpen();
        return this.inTransaction(transaction, () => {
            let changes = 0;
            let lastId = 0;
            for (const { statement, values } of set) {
                const result = this.runOne(statement, values ?? []);
                changes += result.changes.changes;
                lastId = result.changes.lastId;
            }
            return { changes: { changes, lastId } };
        });
    }

    countStep() {
        this.assertAppRuns();
        this.stepsUntilAppCloses -= 1;
    }

    assertAppRuns() {
        if (this.stepsUntilAppCloses === 0) throw new Error('The app was closed');
    }

    private runOne(statement: string, values: BindValue[]) {
        this.countStep();
        // prepare() compiles only the first statement, like Android's SQLiteStatement.
        const stmt = this.db.prepare(statement);
        try {
            stmt.bind(toBindValues(values));
            while (stmt.step()) { /* drain rows, e.g. from RETURNING or RAISE checks */ }
        } finally {
            stmt.free();
        }
        return { changes: { changes: this.db.getRowsModified(), lastId: this.lastId() } };
    }

    private inTransaction<T>(wrap: boolean, work: () => T): T {
        if (!wrap) return work();
        this.db.run('BEGIN TRANSACTION');
        try {
            const result = work();
            this.db.run('COMMIT');
            return result;
        } catch (error) {
            this.db.run('ROLLBACK');
            throw error;
        }
    }

    private lastId(): number {
        const result = this.db.exec('SELECT last_insert_rowid() AS id');
        return Number(result[0]?.values[0]?.[0] ?? 0);
    }

    private assertOpen() {
        if (!this.isOpen) throw new Error('Database is not open');
    }
}
