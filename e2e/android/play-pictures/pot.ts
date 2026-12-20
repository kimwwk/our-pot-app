/**
 * The made-up pot in the Google Play pictures: three people who put money into one pot every
 * month for food and bills, Alex 200, Noor 175 and Sam 125, from two months ago until today,
 * which is always a 20th (see setDate in phone.ts). With three, Home shows two bars to compare
 * and one card marked "Low".
 *
 * Worked out by hand, with the groceries of 82.40 that the AI adds while the pictures are taken:
 * put in 1,500.00 (Alex 600, Noor 525, Sam 375), spent 1,287.30, so 429.10 each. Sam needs to top
 * up 54.10, and 212.70 is left in the pot.
 */
import type { Page } from '@playwright/test';
import { ulid } from 'ulid';
import { execute, query } from '../app';

const PEOPLE = ['Alex', 'Sam', 'Noor'] as const;
type Who = 'The Pot' | (typeof PEOPLE)[number];

/** How many days ago, or a day in an earlier month. */
type When = number | { monthsAgo: number; day: number };

interface Entry {
    when: When;
    name: string;
    amount: number;
    /** None for money put in. */
    category?: string;
    /** The pot pays, unless this says who. */
    who?: Who;
}

const ENTRIES: Entry[] = [
    { when: 0, name: 'Coffee beans', amount: 16.80, category: 'Café' },
    { when: 0, name: 'Train tickets', amount: 24.60, category: 'Transport' },
    { when: 1, name: 'Cat food', amount: 27.95, category: 'Pets' },
    { when: 1, name: 'Cinema', amount: 28.50, category: 'Entertainment' },
    { when: 3, name: 'Pizza night', amount: 38.50, category: 'Dining Out' },
    { when: 5, name: 'Electricity bill', amount: 71.35, category: 'Utilities' },
    { when: 9, name: 'Internet', amount: 54.99, category: 'Internet & phone' },
    { when: 11, name: 'Groceries', amount: 63.27, category: 'Groceries' },
    { when: 12, name: 'Monthly top-up', amount: 125, who: 'Sam' },
    { when: 13, name: 'Monthly top-up', amount: 175, who: 'Noor' },
    { when: 13, name: 'Monthly top-up', amount: 200, who: 'Alex' },

    { when: { monthsAgo: 1, day: 21 }, name: 'Vet check-up', amount: 64.20, category: 'Pets' },
    { when: { monthsAgo: 1, day: 17 }, name: 'Electricity bill', amount: 68.90, category: 'Utilities' },
    { when: { monthsAgo: 1, day: 14 }, name: 'Dinner out', amount: 62.30, category: 'Dining Out' },
    { when: { monthsAgo: 1, day: 11 }, name: 'Groceries', amount: 78.46, category: 'Groceries' },
    { when: { monthsAgo: 1, day: 10 }, name: 'Internet', amount: 54.99, category: 'Internet & phone' },
    { when: { monthsAgo: 1, day: 4 }, name: 'Groceries', amount: 91.12, category: 'Groceries' },
    { when: { monthsAgo: 1, day: 3 }, name: 'Monthly top-up', amount: 125, who: 'Sam' },
    { when: { monthsAgo: 1, day: 2 }, name: 'Monthly top-up', amount: 175, who: 'Noor' },
    { when: { monthsAgo: 1, day: 2 }, name: 'Monthly top-up', amount: 200, who: 'Alex' },
    { when: { monthsAgo: 1, day: 2 }, name: 'Bus passes', amount: 44.50, category: 'Transport' },

    { when: { monthsAgo: 2, day: 27 }, name: 'Cleaning supplies', amount: 35.48, category: 'Household' },
    { when: { monthsAgo: 2, day: 24 }, name: 'Birthday gift', amount: 39.90, category: 'Gifts' },
    { when: { monthsAgo: 2, day: 19 }, name: 'Groceries', amount: 84.07, category: 'Groceries' },
    { when: { monthsAgo: 2, day: 17 }, name: 'Electricity bill', amount: 66.48, category: 'Utilities' },
    { when: { monthsAgo: 2, day: 10 }, name: 'Internet', amount: 54.99, category: 'Internet & phone' },
    { when: { monthsAgo: 2, day: 9 }, name: 'Takeaway', amount: 31.20, category: 'Dining Out' },
    { when: { monthsAgo: 2, day: 5 }, name: 'Groceries', amount: 102.35, category: 'Groceries' },
    { when: { monthsAgo: 2, day: 3 }, name: 'Monthly top-up', amount: 125, who: 'Sam' },
    { when: { monthsAgo: 2, day: 3 }, name: 'Monthly top-up', amount: 175, who: 'Noor' },
    { when: { monthsAgo: 2, day: 3 }, name: 'Monthly top-up', amount: 200, who: 'Alex' },
];

/** Next to the six that a new pot starts with. */
const MORE_CATEGORIES = { 'Café': 'coffee', 'Pets': 'paw-print', 'Internet & phone': 'wifi', 'Household': 'spray-can', 'Gifts': 'gift' };

/** What the list of pots shows next to the one above. With four pots, the list covers the card behind it. */
const OTHER_POTS = [
    { name: 'Lisbon trip', icon: 'lucide:plane', currency: 'EUR', people: ['Alex', 'Sam', 'Noor', 'Eli'], putIn: 600, spent: 271.60 },
    { name: 'Date nights', icon: 'lucide:heart', currency: 'CAD', people: ['Alex', 'Sam'], putIn: 200, spent: 113.75 },
    { name: 'Beach week', icon: 'lucide:tree-palm', currency: 'GBP', people: ['Alex', 'Sam', 'Mia'], putIn: 450, spent: 304.80 },
];

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const cents = (amount: number) => Math.round(amount * 100);
const day = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

/** A day as the app stores it, counted from today on the phone. */
export async function phoneDay(page: Page, when: When): Promise<string> {
    const [year, month, date] = await page.evaluate(() => {
        const now = new Date();
        return [now.getFullYear(), now.getMonth(), now.getDate()];
    });
    return day(typeof when === 'number'
        ? new Date(year, month, date - when)
        : new Date(year, month - when.monthsAgo, when.day));
}

/** Turn the empty pot of a fresh install into the pot in the pictures. The app shows it after a restart. */
export async function fillPot(page: Page) {
    const [pot] = await query(page, 'SELECT id, created_at FROM accounts');
    const now = String(pot.created_at);
    const joined = (index: number) => new Date(Date.parse(now) + (index + 1) * 1000).toISOString();
    await execute(page, [
        `UPDATE accounts SET name = 'Home', currency = 'CAD', emoji = 'lucide:house';`,
        ...PEOPLE.map((name, index) => `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
            VALUES (${quote(ulid())}, ${quote(String(pot.id))}, ${quote(name)}, 'member', 0, '${joined(index)}', '${joined(index)}');`),
        ...Object.entries(MORE_CATEGORIES).map(([name, icon]) => `INSERT INTO categories (id, account_id, name, icon, created_at, updated_at)
            VALUES (${quote(ulid())}, ${quote(String(pot.id))}, ${quote(name)}, 'lucide:${icon}', '${joined(0)}', '${joined(0)}');`),
    ].join('\n'));
    const ids = async (table: string) => Object.fromEntries(
        (await query(page, `SELECT id, name FROM ${table} WHERE account_id = ?`, [pot.id])).map(({ id, name }) => [name, String(id)]));
    const members = await ids('members');
    const categories = await ids('categories');

    const rows = [];
    for (const { when, name, amount, category, who = 'The Pot' } of ENTRIES) {
        const date = await phoneDay(page, when);
        const type = category ? 'EXPENSE' : 'DEPOSIT';
        rows.push(`INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, created_at, updated_at)
            VALUES (${quote(ulid())}, ${quote(String(pot.id))}, ${quote(members[who])}, ${category ? quote(categories[category]) : 'NULL'}, '${type}', ${cents(amount)},
            ${quote(name)}, ${quote(name)}, '${date}', '${date}T12:00:00.000Z', '${date}T12:00:00.000Z');`);
    }
    await execute(page, rows.join('\n'));
}

/** The other pots in the list under "Current Pot". Older than the first one: the app opens the newest. */
export async function addOtherPots(page: Page) {
    const [pot] = await query(page, 'SELECT created_at FROM accounts');
    const today = await phoneDay(page, 0);
    const rows = OTHER_POTS.flatMap(({ name, icon, currency, people, putIn, spent }, index) => {
        const [potId, kitty] = [ulid(), ulid()];
        const created = new Date(Date.parse(String(pot.created_at)) - (index + 1) * 60_000).toISOString();
        const entry = (type: string, amount: number) => `INSERT INTO transactions (id, account_id, member_id, type, amount, merchant, description, date, created_at, updated_at)
            VALUES (${quote(ulid())}, ${quote(potId)}, ${quote(kitty)}, '${type}', ${cents(amount)}, 'Entry', 'Entry', '${today}', '${created}', '${created}');`;
        return [
            `INSERT INTO accounts (id, name, emoji, currency, balance, created_at, updated_at)
                VALUES (${quote(potId)}, ${quote(name)}, '${icon}', '${currency}', 0, '${created}', '${created}');`,
            `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
                VALUES (${quote(kitty)}, ${quote(potId)}, 'The Pot', 'owner', 1, '${created}', '${created}');`,
            ...people.map((person) => `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
                VALUES (${quote(ulid())}, ${quote(potId)}, ${quote(person)}, 'member', 0, '${created}', '${created}');`),
            entry('DEPOSIT', putIn),
            entry('EXPENSE', spent),
        ];
    });
    await execute(page, rows.join('\n'));
}
