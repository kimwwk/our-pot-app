/**
 * Backup files in the format the app writes: the JSON of the SQLite plugin's
 * exportToJson('full'), wrapped as { export: {...} }, encoded as UTF-8 bytes.
 */
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { listTables } from './snapshot';

interface BackupTable {
    name: string;
    schema: { column?: string; foreignkey?: string; value: string }[];
    values: unknown[][];
}

export interface BackupJson {
    export: {
        database: string;
        version: number;
        encrypted: boolean;
        mode: string;
        tables: BackupTable[];
    };
}

export async function makeBackupJson(db: SQLiteDBConnection): Promise<BackupJson> {
    const tables: BackupTable[] = [];
    for (const name of await listTables(db)) {
        const columns = (await db.query(`PRAGMA table_info(${name})`)).values ?? [];
        const foreignKeys = (await db.query(`PRAGMA foreign_key_list(${name})`)).values ?? [];
        const rows = (await db.query(`SELECT * FROM ${name} ORDER BY rowid`)).values ?? [];
        tables.push({
            name,
            schema: [
                ...columns.map((c) => ({ column: c.name as string, value: `${c.type}${c.notnull ? ' NOT NULL' : ''}` })),
                ...foreignKeys.map((f) => ({ foreignkey: f.from as string, value: `REFERENCES ${f.table}(${f.to})` })),
            ],
            // The plugin writes the text "null" as an empty value.
            values: rows.map((row) => columns.map((c) => (row[c.name as string] === 'null' ? null : row[c.name as string]))),
        });
    }
    return { export: { database: 'ourpot_db', version: 1, encrypted: false, mode: 'full', tables } };
}

export function toBytes(content: string | object): Uint8Array {
    return new TextEncoder().encode(typeof content === 'string' ? content : JSON.stringify(content));
}
