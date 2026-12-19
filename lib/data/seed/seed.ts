import { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { ulid } from 'ulid';

/**
 * What every version has started a new pot with, in this order. Don't edit the list:
 * finishCutOffStarts() compares pots that are already on phones with it.
 */
const STARTING_CATEGORIES = [
    { name: 'Groceries', icon: '🛒', color: '#10B981' }, // Emerald
    { name: 'Transport', icon: '🚆', color: '#3B82F6' }, // Blue
    { name: 'Rent', icon: '🏠', color: '#F59E0B' }, // Amber
    { name: 'Entertainment', icon: '🎭', color: '#EC4899' }, // Pink
    { name: 'Utilities', icon: '⚡', color: '#6366F1' }, // Indigo
    { name: 'Dining Out', icon: '🍽️', color: '#F43F5E' }, // Rose
];

/** "The Pot" member. Like the categories, it is written with the pot's own created_at. */
function insertKitty(accountId: string, createdAt: string) {
    return {
        statement: 'INSERT INTO members (id, account_id, name, role, is_kitty, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        values: [ulid(), accountId, 'The Pot', 'owner', 1, null, createdAt, createdAt],
    };
}

function insertCategory(accountId: string, category: typeof STARTING_CATEGORIES[number], createdAt: string, deletedAt: string | null = null) {
    return {
        statement: 'INSERT INTO categories (id, account_id, name, icon, color, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        values: [ulid(), accountId, category.name, category.icon, category.color, createdAt, createdAt, deletedAt],
    };
}

export async function seedData(db: SQLiteDBConnection) {
    console.log('Checking seed data...');

    // Check if any accounts exist
    const accountsResult = await db.query('SELECT COUNT(*) as count FROM accounts');
    const count = accountsResult.values?.[0]?.count || 0;

    if (count > 0) {
        console.log('Data already exists, skipping seed');
        try {
            await finishCutOffStarts(db);
        } catch (error) {
            // The app works without the missing rows, so don't stop it from starting.
            console.error('Failed to add missing starting data:', error);
        }
        return;
    }

    console.log('Seeding initial data...');

    const accountId = ulid();
    const now = new Date().toISOString();

    // One transaction: if the app is closed half way, the next start finds no pot and seeds again.
    await db.executeSet([
        {
            statement: 'INSERT INTO accounts (id, name, emoji, currency, balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            values: [accountId, 'Our Pot', '🏠', 'CAD', 0, now, now],
        },
        insertKitty(accountId, now),
        ...STARTING_CATEGORIES.map((category) => insertCategory(accountId, category, now)),
    ], true);

    console.log('Seed complete with default data only');
}

/**
 * Add what a cut-off start left out of a pot.
 *
 * Up to 2.1.1 the pot, "The Pot" member and the categories were saved one by one, in that
 * order and all with the pot's created_at. If the app was closed in between, the rest was
 * never written. Such a row can be told from one the user removed: removing only sets
 * deleted_at, so a removed row is still in the table, and created_at never changes.
 * A pot whose rows do not fit a cut-off start exactly is left alone.
 */
async function finishCutOffStarts(db: SQLiteDBConnection) {
    const pots = (await db.query('SELECT id, created_at FROM accounts WHERE deleted_at IS NULL')).values ?? [];
    const kitties = (await db.query('SELECT account_id, created_at FROM members WHERE is_kitty = 1')).values ?? [];
    const categories = (await db.query('SELECT account_id, name, created_at, updated_at FROM categories')).values ?? [];

    const missing: { statement: string; values: unknown[] }[] = [];
    for (const pot of pots) {
        const potKitties = kitties.filter((kitty) => kitty.account_id === pot.id);
        const potCategories = categories.filter((category) => category.account_id === pot.id);

        // The categories written with the pot: the first ones of the list, unless the user changed them since.
        const written = potCategories.filter((category) => category.created_at === pot.created_at);
        const expected = STARTING_CATEGORIES.slice(0, written.length).map((category) => category.name);
        const cutOffBeforeKitty = potKitties.length === 0 && written.length === 0;
        const cutOffAfterKitty = potKitties.some((kitty) => kitty.created_at === pot.created_at)
            && written.every((category) => expected.includes(category.name) || category.updated_at !== category.created_at);
        if (!cutOffBeforeKitty && !cutOffAfterKitty) continue;

        if (cutOffBeforeKitty) missing.push(insertKitty(pot.id, pot.created_at));
        for (const category of STARTING_CATEGORIES.slice(written.length)) {
            // If the user has made (or removed) one with this name, add ours as already removed:
            // they don't get a second one, and the next start sees that nothing is missing.
            const taken = potCategories.some(({ name }) => name.trim().toLowerCase() === category.name.toLowerCase());
            missing.push(insertCategory(pot.id, category, pot.created_at, taken ? pot.created_at : null));
        }
    }

    if (missing.length === 0) return;
    console.log(`Adding ${missing.length} rows of starting data that were never written`);
    await db.executeSet(missing, true);
}
