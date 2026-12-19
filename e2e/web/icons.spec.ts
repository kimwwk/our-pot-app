/**
 * Category and pot icons: what is picked is stored by name, and that name is
 * never shown to the user or sent to the AI. Icons saved as emoji before the
 * icon set are shown with it but stay stored as they were.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, query } from './app';
import { mockAiApi, toolCalls, text } from './ai-mock';
import { addExpense } from '../ui';

// Text as wide as on a phone. A Linux desktop rounds the width of each letter, mostly up.
test.use({ launchOptions: { args: ['--font-render-hinting=none'] } });

/** Names in the icon picker that are wider than their place, with the text as large as the phone's setting makes it. */
async function namesThatDoNotFit(page: Page, width: number, textSize: number) {
    await page.setViewportSize({ width, height: 844 });
    return page.getByRole('group', { name: 'Icon' }).getByRole('button').evaluateAll((buttons, textSize) => buttons.filter((button) => {
        const name = button.lastElementChild as HTMLElement;
        name.style.fontSize = '';
        name.style.fontSize = `${parseFloat(getComputedStyle(name).fontSize) * textSize}px`;
        const text = document.createRange();
        text.selectNodeContents(name);
        return text.getBoundingClientRect().width > button.getBoundingClientRect().width + 0.5;
    }).map((button) => button.textContent), textSize);
}

const storedIcons = (page: Page) => query(page, 'SELECT name, icon, color FROM categories ORDER BY name');

async function expectNoStoredNames(page: Page) {
    await expect(page.locator('body')).not.toContainText('lucide', { useInnerText: true });
}

test('picked icons are stored by name and shown only as icons', async ({ page }) => {
    await openApp(page);
    const before = await storedIcons(page);
    expect(before.map((category) => category.icon)).toEqual(['🍽️', '🎭', '🛒', '🏠', '🚆', '⚡']);

    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /^category Categories/ }).click();
    await page.getByRole('button', { name: 'Add category', exact: true }).click();
    expect(await namesThatDoNotFit(page, 320, 1)).toEqual([]);
    expect(await namesThatDoNotFit(page, 360, 1.3)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('textbox', { name: 'e.g. Groceries' }).fill('Cat food');
    await page.getByRole('button', { name: 'Pets', exact: true }).click();
    await page.getByRole('button', { name: 'Add Category', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden(); // its preview shows the name too
    await expect(page.getByText('Cat food')).toBeVisible();
    await expectNoStoredNames(page);
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await page.getByRole('button', { name: /Name & Currency/ }).click();
    await page.getByRole('button', { name: 'Couple', exact: true }).click();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    expect(await storedIcons(page)).toEqual([{ name: 'Cat food', icon: 'lucide:paw-print', color: '#ec4899' }, ...before]);
    expect(await query(page, 'SELECT emoji FROM accounts')).toEqual([{ emoji: 'lucide:heart' }]);

    await page.getByRole('link', { name: /Home/ }).click();
    await addExpense(page, { amount: '9', merchant: 'Pet shop', category: 'Cat food' });
    await expect(page.getByText('Pet shop')).toBeVisible();
    await expectNoStoredNames(page);
    await page.getByRole('button', { name: /Current Pot/ }).click();
    await expect(page.getByText('Switch Pot')).toBeVisible();
    await expectNoStoredNames(page);
    await page.mouse.click(200, 700); // closes the pot list

    const [category] = await query(page, `SELECT id FROM categories WHERE name = 'Cat food'`);
    const requests = await mockAiApi(page, [
        toolCalls({ toolName: 'getCategories', input: {} }),
        toolCalls({ toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 5, description: 'Cat treats', categoryId: category.id } }),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Cat treats' } }),
        text('Done.'),
    ]);
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill('Cat treats 5');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByRole('button', { name: 'check Approve' })).toBeVisible();
    await expect(page.getByText('Cat food', { exact: true })).toBeVisible();
    await expectNoStoredNames(page);
    expect(JSON.stringify(requests)).toContain('Cat food');
    expect(JSON.stringify(requests)).not.toContain('lucide');
});
