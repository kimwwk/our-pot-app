/**
 * A pot and a category whose name is one long word, at the narrowest common
 * phone width: the name stays in its box on each screen that shows it, and it
 * can be read whole at the top of the screen and where one is chosen.
 *
 * The same for a member: members.spec.ts. Screenshots are attached to the report.
 */
import { test, expect, type Page } from '@playwright/test';
import { fillInExpense } from '../ui';
import { execute, openApp } from './app';
import { expectNameFits, expectWholeName, LONG_WORD } from './long-names';

test.use({ viewport: { width: 360, height: 780 } });

const openSettings = (page: Page) => page.getByRole('navigation').getByRole('link', { name: /Settings/ }).click();

async function change(page: Page, statements: string) {
    await openApp(page);
    await execute(page, statements);
    await page.reload();
    await openApp(page);
}

test.describe('a pot', () => {
    const OTHER = `${LONG_WORD}s`;

    test.beforeEach(({ page }) => change(page, `
        UPDATE accounts SET name = '${LONG_WORD}';
        INSERT INTO accounts (id, name, currency, balance, created_at, updated_at)
            VALUES ('pot-2', '${OTHER}', 'GBP', 0, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z');
    `));

    test('stays in its box at the top of the screen and in the list of pots', async ({ page }, testInfo) => {
        const top = page.getByRole('banner');
        const bell = top.getByRole('button', { name: 'notifications' });
        const current = top.getByRole('button', { name: /^Current Pot/ });
        await expectNameFits(page, testInfo, 'top of the screen', [bell]);
        await expectWholeName(current.getByText(LONG_WORD, { exact: true }));
        expect((await bell.boundingBox())!.width, 'width of the bell').toBe(40);

        await current.click();
        const inList = (name: string) => top.getByRole('paragraph').filter({ hasText: new RegExp(`^${name}$`) });
        await expectNameFits(page, testInfo, 'list of pots', [top.getByText('check_circle')]);
        await expectWholeName(inList(LONG_WORD));
        await expectWholeName(inList(OTHER));
    });

    test('stays in its box in Settings and where it is edited', async ({ page }, testInfo) => {
        await openSettings(page);
        const row = page.getByRole('button', { name: /Name & Currency/ });
        await expectNameFits(page, testInfo, 'settings', [row.getByText('chevron_right')]);

        await row.click();
        await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue(LONG_WORD);
        await expectNameFits(page, testInfo, 'edit pot');
    });
});

test.describe('a category', () => {
    test.beforeEach(({ page }) => change(page, `
        UPDATE categories SET name = '${LONG_WORD}' WHERE name = 'Groceries';
        UPDATE categories SET name = 'Pharmaceuticals' WHERE name = 'Transport';
        UPDATE categories SET name = 'Telecommunications' WHERE name = 'Utilities';
    `));

    test('stays in its box in Manage Categories and where it is edited', async ({ page }, testInfo) => {
        await openSettings(page);
        await page.getByRole('button', { name: /Categories/ }).click();
        await expectNameFits(page, testInfo, 'manage categories', [page.getByRole('button', { name: `Delete ${LONG_WORD}` })]);

        await page.getByText(LONG_WORD, { exact: true }).click();
        await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue(LONG_WORD);
        await expectNameFits(page, testInfo, 'edit category');
    });

    test('stays in its box where the category of an expense is chosen', async ({ page }, testInfo) => {
        await fillInExpense(page, { amount: '12', merchant: 'Bakery', category: LONG_WORD });
        const field = page.getByRole('button', { name: /^Category/ });
        const choice = page.getByRole('button', { name: LONG_WORD, exact: true });
        await expect(choice).toBeHidden();
        await expectNameFits(page, testInfo, 'add expense', [field]);

        await field.click();
        await expectNameFits(page, testInfo, 'categories to choose from', [choice.locator('.lucide-check')]);
        await expectWholeName(choice.getByText(LONG_WORD));

        // A word that fits its card stays in one piece, a wider one is broken there.
        const height = (name: string) => page.getByText(name, { exact: true }).evaluate((box) => box.getBoundingClientRect().height);
        const line = await height('Rent');
        expect(await height('Pharmaceuticals')).toBe(line);
        expect(await height('Telecommunications')).toBe(2 * line);
    });
});
