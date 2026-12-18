/**
 * What the app does to its database every time it starts (see SQLiteContext):
 * run the migrations, then seed a default pot if there is none.
 */
import { Capacitor } from '@capacitor/core';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { runMigrations, migrations } from '@/lib/data/migrations/migrate';
import { seedData } from '@/lib/data/seed/seed';

export type Platform = 'web' | 'android';

/**
 * Tests that use this must mock '@capacitor/core' so the platform can be chosen:
 *   jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
 * The web build runs migrations with execute(); Android splits them into
 * statements and runs them with executeSet(). Both paths must be tested.
 */
export function usePlatform(platform: Platform) {
    (Capacitor.getPlatform as jest.Mock).mockReturnValue(platform);
}

export async function startApp(db: SQLiteDBConnection) {
    await runMigrations(db);
    await seedData(db);
}

export const LATEST_MIGRATION = Math.max(...migrations.map((m) => m.version));

/** The schema with comments and spacing removed, so the two migration paths can be compared. */
export async function readSchema(db: SQLiteDBConnection): Promise<string[]> {
    const result = await db.query(
        `SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`
    );
    return (result.values ?? []).map((row) => {
        const sql = String(row.sql ?? '')
            .split('\n')
            .filter((line) => !line.trim().startsWith('--'))
            .join(' ')
            .replace(/\s+/g, ' ')
            .replace(/\s*([(),;])\s*/g, '$1')
            .trim();
        return `${row.type} ${row.name}: ${sql}`;
    });
}

/** Keep the app's progress logging out of test output. */
export function silenceAppLogs() {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
}
