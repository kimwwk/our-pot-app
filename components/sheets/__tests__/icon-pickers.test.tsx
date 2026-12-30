/**
 * Picking a category's or a pot's icon, and leaving it alone: editing only the
 * name must not rewrite the stored icon or colour, also when there is none.
 * Also what the pot sheet says before a pot's currency changes.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CategorySheet } from '../CategorySheet';
import { ManageCategoriesSheet } from '../ManageCategoriesSheet';
import { PotSheet } from '../PotSheet';
import { CategoryRepository } from '@/lib/data/repositories/CategoryRepository';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import type { Account, Category } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
const mockApp: { db: unknown; account: { id: string } | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account }) }));

const STAMPS = { created_at: '2026-12-01', updated_at: '2026-12-01' };
const category = (icon?: string, color?: string): Category => ({ id: 'c', account_id: 'p', name: 'Food', icon, color, ...STAMPS });
const pot = (emoji: string): Account => ({ id: 'p', name: 'Home', emoji, currency: 'JPY', balance: 0, ...STAMPS });

const rename = (to: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value: to } });
const pick = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
const picked = () => screen.getAllByRole('button', { pressed: true }).map((button) => button.textContent);

describe('the category sheet', () => {
    const openSheet = (existing?: Category) => {
        const onSubmit = jest.fn();
        render(<CategorySheet isOpen onClose={jest.fn()} onSubmit={onSubmit} category={existing} />);
        return onSubmit;
    };

    it('saves the picked icon by name, with its colour', () => {
        const onSubmit = openSheet();
        expect(picked()).toEqual(['Other']);
        rename('Cat food');
        pick('Pets');
        fireEvent.click(screen.getByRole('button', { name: 'Add Category' }));
        expect(onSubmit).toHaveBeenCalledWith({ name: 'Cat food', icon: 'lucide:paw-print', color: '#ec4899' });
    });

    it.each([['🛒', '#10B981'], ['🧸', '#ec4899'], ['lucide:coffee', '#8b5cf6'], [undefined, undefined]])('saves only the name when only the name changes, for %s', (icon, color) => {
        const onSubmit = openSheet(category(icon, color));
        rename('Weekly shop');
        save();
        expect(onSubmit.mock.calls).toStrictEqual([[{ name: 'Weekly shop' }]]);
    });

    it('saves only the colour when only the colour of an emoji changes', () => {
        const onSubmit = openSheet(category('🧸', '#ec4899'));
        pick('Teal');
        save();
        expect(onSubmit.mock.calls).toStrictEqual([[{ name: 'Food', color: '#14b8a6' }]]);
    });

    it('can be closed with a button that has a name', () => {
        const onClose = jest.fn();
        render(<CategorySheet isOpen onClose={onClose} onSubmit={jest.fn()} />);
        pick('Cancel');
        expect(onClose).toHaveBeenCalled();
    });

    it('marks the icon that stands in for an old emoji as the picked one', () => {
        openSheet(category('🍽️', '#F43F5E'));
        expect(picked()).toEqual(['Dining out']);
    });

    it('offers colours, with their names, only for an emoji that is not in the set', () => {
        openSheet(category('🧸', '#ec4899'));
        screen.getByRole('button', { name: 'Pink', pressed: true });
        pick('Kids');
        expect(screen.queryByRole('button', { name: 'Pink' })).toBeNull();
    });
});

describe('the list of categories, on a real database', () => {
    const stored = async (db: NodeSQLiteConnection, name: string) =>
        (await db.query('SELECT name, icon, color FROM categories WHERE name = ?', [name])).values;

    it('keeps a category without an icon as it is when it gets a new name, and gives a new one the default', async () => {
        silenceAppLogs();
        const db = await NodeSQLiteConnection.create();
        await startApp(db.asPlugin);
        const accountId = String((await db.query('SELECT id FROM accounts')).values[0].id);
        mockApp.db = db.asPlugin;
        mockApp.account = { id: accountId };
        // As the AI makes one when it gives no icon.
        await db.run('INSERT INTO categories (id, account_id, name, icon, color) VALUES (?, ?, ?, NULL, NULL)', ['ai', accountId, 'Beer']);
        render(<ManageCategoriesSheet isOpen onClose={jest.fn()} onUpdate={jest.fn()} categories={await new CategoryRepository(db.asPlugin).getAllByAccount(accountId)} />);

        fireEvent.click(screen.getByText('Beer'));
        fireEvent.change(screen.getByPlaceholderText('e.g. Groceries'), { target: { value: 'Drinks' } });
        save();
        await waitFor(async () => expect(await stored(db, 'Drinks')).toEqual([{ name: 'Drinks', icon: null, color: null }]));

        pick('Add category');
        fireEvent.change(screen.getAllByPlaceholderText('e.g. Groceries').at(-1)!, { target: { value: 'Misc' } });
        pick('Add Category');
        await waitFor(async () => expect(await stored(db, 'Misc')).toEqual([{ name: 'Misc', icon: 'lucide:circle-ellipsis', color: '#94a3b8' }]));
    });
});

describe('the pot sheet', () => {
    const openSheet = (existing?: Account) => {
        const onSubmit = jest.fn();
        render(<PotSheet isOpen onClose={jest.fn()} onSubmit={onSubmit} pot={existing} />);
        return onSubmit;
    };

    it('saves the picked icon by name', () => {
        const onSubmit = openSheet();
        rename('Kyoto');
        pick('Trip');
        fireEvent.click(screen.getByRole('button', { name: 'Create Pot' }));
        expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kyoto', emoji: 'lucide:plane' }));
    });

    it.each(['🏡', '🧳', 'lucide:coins', ''])('does not save an icon when only the name changes, for %p', (emoji) => {
        const onSubmit = openSheet(pot(emoji));
        rename('Our home');
        save();
        expect(onSubmit.mock.calls).toStrictEqual([[{ name: 'Our home', currency: 'JPY' }]]);
    });

    it.each([
        ['Chinese Yuan', 'JP¥1,500 becomes CN¥1,500'], // both write ¥ on their own screens
        ['Canadian Dollar', 'JP¥1,500 becomes CA$1,500'],
        ['British Pound', 'JP¥1,500 becomes £1,500'],
    ])('says what an amount becomes when a yen pot changes to the %s', (currency, change) => {
        openSheet(pot(''));
        pick(currency);
        screen.getByText(`Amounts keep their numbers: ${change}. Nothing is converted.`);
    });
});
