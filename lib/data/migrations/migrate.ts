import { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { Capacitor } from '@capacitor/core';

import initialSchema from './001_initial_schema';
import addNoteToTransactions from './002_add_note_to_transactions';

interface Migration {
    version: number;
    description: string;
    up: string;
    /** The columns it adds, as 'table.column'. A backup from before it lacks them and can still be restored. */
    addedColumns?: string[];
}

export const migrations: Migration[] = [
    {
        version: 1,
        description: 'Initial Schema - includes accounts, members, transactions, categories, changesets',
        up: initialSchema
    },
    {
        version: 2,
        description: 'Add note column to transactions table (BUG-005)',
        up: addNoteToTransactions,
        addedColumns: ['transactions.note']
    }
];

/**
 * Up to 2.1.1 a migration and the record that it ran were saved in two steps. A phone that
 * closed the app between them has migration 2's column but no record of it, and adding the
 * column again fails on every start.
 */
async function hasNoteColumn(db: SQLiteDBConnection): Promise<boolean> {
    const columns = await db.query('PRAGMA table_info(transactions)');
    return (columns.values ?? []).some((column) => column.name === 'note');
}

export async function runMigrations(db: SQLiteDBConnection) {
    console.log('Running migrations...');

    // Create migrations table if not exists
    await db.run(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at TEXT NOT NULL DEFAULT (datetime('now')),
            description TEXT
        )
    `);

    // Get current version
    const result = await db.query('SELECT MAX(version) as current_version FROM schema_migrations');
    const currentVersion = result.values?.[0]?.current_version || 0;

    console.log(`Current DB Version: ${currentVersion}`);

    const isWeb = Capacitor.getPlatform() === 'web';

    for (const migration of migrations) {
        if (migration.version > currentVersion) {
            console.log(`Applying migration ${migration.version}: ${migration.description}`);
            try {
                const alreadyApplied = migration.version === 2 && await hasNoteColumn(db);
                // The record is part of the migration's own transaction: if the app is closed
                // half way, the next start finds either both or neither.
                const record = `INSERT INTO schema_migrations (version, description) VALUES (${migration.version}, '${migration.description.replace(/'/g, "''")}');`;
                const sql = alreadyApplied ? record : `${migration.up}\n${record}`;

                if (isWeb) {
                    // Web: use execute() which handles multiple statements
                    await db.execute(sql, true);
                } else {
                    // Mobile: use executeSet() with Statement Array Definition (SAD)
                    // Smart SQL parsing that handles BEGIN...END blocks in triggers
                    const cleanedSql = sql
                        .split('\n')
                        .map(line => line.trim())
                        .filter(line => !line.startsWith('--') && line.length > 0)
                        .join('\n');

                    const statements: { statement: string; values: unknown[] }[] = [];
                    let currentStatement = '';
                    let insideBeginEnd = false;

                    // Split by semicolons but respect BEGIN...END blocks
                    const lines = cleanedSql.split('\n');
                    for (const line of lines) {
                        currentStatement += line + '\n';

                        // Check if we're entering or leaving a BEGIN...END block
                        const upperLine = line.toUpperCase();
                        if (upperLine.includes('BEGIN')) {
                            insideBeginEnd = true;
                        }
                        if (upperLine.includes('END;')) {
                            insideBeginEnd = false;
                            // Statement is complete
                            const trimmed = currentStatement.trim();
                            if (trimmed) {
                                statements.push({ statement: trimmed, values: [] });
                            }
                            currentStatement = '';
                            continue;
                        }

                        // If not inside BEGIN...END and line ends with semicolon, it's a complete statement
                        if (!insideBeginEnd && line.trim().endsWith(';')) {
                            const trimmed = currentStatement.trim();
                            if (trimmed) {
                                statements.push({ statement: trimmed, values: [] });
                            }
                            currentStatement = '';
                        }
                    }

                    // Add any remaining statement
                    if (currentStatement.trim()) {
                        statements.push({ statement: currentStatement.trim(), values: [] });
                    }

                    if (statements.length > 0) {
                        await db.executeSet(statements, true);
                    }
                }

                console.log(`Migration ${migration.version} applied successfully`);
            } catch (error) {
                console.error(`Failed to apply migration ${migration.version}:`, error);
                throw error;
            }
        }
    }

    console.log('Migrations complete');
}
