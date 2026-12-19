/**
 * Picking a category's or a pot's icon, and leaving it alone: editing only the
 * name must not rewrite an icon or colour chosen before the new icons.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { CategorySheet } from '../CategorySheet';
import { PotSheet } from '../PotSheet';
import type { Account, Category } from '@/lib/data/types';

const STAMPS = { created_at: '2026-12-01', updated_at: '2026-12-01' };
const category = (icon: string, color: string): Category => ({ id: 'c', account_id: 'p', name: 'Food', icon, color, ...STAMPS });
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

    it.each([['🛒', '#10B981'], ['🧸', '#ec4899'], ['lucide:coffee', '#8b5cf6']])('keeps %s and its colour when only the name changes', (icon, color) => {
        const onSubmit = openSheet(category(icon, color));
        rename('Weekly shop');
        save();
        expect(onSubmit).toHaveBeenCalledWith({ name: 'Weekly shop', icon, color });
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

    it.each(['🏡', '🧳', 'lucide:coins'])('keeps %s when only the name changes', (emoji) => {
        const onSubmit = openSheet(pot(emoji));
        rename('Our home');
        save();
        expect(onSubmit).toHaveBeenCalledWith({ name: 'Our home', emoji, currency: 'JPY' });
    });
});
