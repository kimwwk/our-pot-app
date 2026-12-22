/**
 * Which icon is shown for what is stored in `categories.icon` and
 * `accounts.emoji`: the app's own icons, emoji from before them, and anything else.
 */
import { CATEGORY_ICONS, POT_ICONS, categoryIcon, potIcon } from '../icon-sets';
import { DEFAULT_CATEGORIES } from '../pot';

// The pickers as they were in v2.1.2, plus 📦, saved when no icon was picked.
const OLD_CATEGORY_PICKER = ['🛒', '🍔', '🚗', '🏠', '💡', '🎮', '👕', '💊', '🎬', '✈️', '📱', '🎁', '🐕', '💇', '📚', '⚽'];
const OLD_POT_PICKER = ['🏠', '🏡', '🏢', '💰', '🐷', '🎯', '🎁', '✈️', '🚗', '👨‍👩‍👧‍👦', '❤️', '🌴', '🎉', '📚', '🐕', '⚽'];

describe('the category icons', () => {
    it('are 27, each with its own name, label and drawing', () => {
        expect(CATEGORY_ICONS).toHaveLength(27);
        for (const of of ['value', 'label', 'Icon'] as const) {
            expect(new Set(CATEGORY_ICONS.map((icon) => icon[of])).size).toBe(27);
        }
        for (const icon of CATEGORY_ICONS) expect(categoryIcon(icon.value)).toBe(icon);
    });

    it('replace every emoji the app has offered or saved itself', () => {
        const shown = Object.fromEntries(
            [...OLD_CATEGORY_PICKER, ...DEFAULT_CATEGORIES.map((c) => c.icon), '📦'].map((emoji) => [emoji, categoryIcon(emoji)?.label])
        );
        expect(shown).toEqual({
            '🛒': 'Groceries', '🍔': 'Dining out', '🚗': 'Car & fuel', '🏠': 'Rent & home',
            '💡': 'Electricity', '🎮': 'Games', '👕': 'Clothing', '💊': 'Health',
            '🎬': 'Films', '✈️': 'Travel', '📱': 'Internet & phone', '🎁': 'Gifts',
            '🐕': 'Pets', '💇': 'Personal care', '📚': 'Education', '⚽': 'Sport',
            '🚆': 'Transport', '🎭': 'Going out', '⚡': 'Electricity', '🍽️': 'Dining out',
            '📦': 'Other',
        });
    });

    it.each(['🧸', '🍺', '👩‍🚀', '🇯🇵', '❤️', '1️⃣', '#️⃣', 'ℹ️'])('leave any other emoji as it is: %s', (emoji) => {
        expect(categoryIcon(emoji)).toBeNull();
    });

    it.each([undefined, null, '', 'lucide:from-a-newer-version', 'shopping_cart', 'constructor', '🍺 beer', 'lucide:🍺', '啤酒🍺', '1'])('show Other for %p', (stored) => {
        expect(categoryIcon(stored)?.label).toBe('Other');
    });
});

describe('the pot icons', () => {
    it('each have their own name, label and drawing', () => {
        for (const of of ['value', 'label', 'Icon'] as const) {
            expect(new Set(POT_ICONS.map((icon) => icon[of])).size).toBe(POT_ICONS.length);
        }
        for (const icon of POT_ICONS) expect(potIcon(icon.value)).toBe(icon);
    });

    it('replace every emoji of the old picker, each with a different icon', () => {
        const labels = OLD_POT_PICKER.map((emoji) => potIcon(emoji)?.label);
        expect(labels).toEqual([
            'Home', 'Family home', 'Flat', 'Savings', 'Piggy bank', 'Goal', 'Gift', 'Trip',
            'Car', 'Family', 'Couple', 'Holiday', 'Party', 'Study', 'Pets', 'Sport',
        ]);
    });

    it('leave any other emoji as it is, and show Home for anything else', () => {
        expect(potIcon('🧳')).toBeNull();
        for (const stored of [undefined, null, '', 'lucide:from-a-newer-version']) {
            expect(potIcon(stored)?.label).toBe('Home');
        }
    });
});
