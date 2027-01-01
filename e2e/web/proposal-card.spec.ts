/**
 * The proposal card on a narrow phone, with the text as large as the phone's
 * setting makes it: everything it says is readable and its buttons are in
 * reach, a screen reader gets one sentence for each entry, and an entry changed
 * or deleted while the card waits is shown as it is now.
 *
 * What the card says in each case: components/features/agent/__tests__/proposal-card.test.tsx
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { openApp, query, execute, wrongBalances } from './app';
import { mockAiApi, toolCalls, text } from './ai-mock';

// Text as wide as on a phone. A Linux desktop rounds the width of each letter, mostly up.
test.use({ launchOptions: { args: ['--font-render-hinting=none'] } });

const LONG_NAME = 'The Really Long Name Supermarket & Delicatessen of Saint-Barthélemy';

// The app's clock stands at 1 January: yesterday is in another year, so the card shows its longest dates.
const TODAY = new Date(2027, 0, 1, 12);
test.beforeEach(({ page }) => page.clock.setFixedTime(TODAY));

function daysAgo(days: number) {
    const date = new Date(TODAY);
    date.setDate(date.getDate() - days);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** A pot with Max, yesterday's coffee and an old expense that Max paid. Returns the ids of its categories by name. */
async function openPot(page: Page, currency: string) {
    await openApp(page);
    const [pot] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const categories = Object.fromEntries((await query(page, 'SELECT id, name FROM categories')).map((c) => [String(c.name), String(c.id)]));
    const stamp = TODAY.toISOString();
    const entry = (id: string, member: unknown, category: string, amount: number, name: string, date: string, status: string) =>
        `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at)
            VALUES ('${id}', '${pot.id}', '${member}', '${categories[category]}', 'EXPENSE', ${amount}, '${name}', '${name}', '${date}', '${status}', '${stamp}', '${stamp}');`;
    await execute(page, `
        UPDATE accounts SET currency = '${currency}';
        INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at)
            VALUES ('max', '${pot.id}', 'Maximiliana-Alexandra Featherstonehaugh', 'member', 0, '${stamp}', '${stamp}');
        ${entry('coffee', kitty.id, 'Dining Out', 450, 'Coffee', daysAgo(1), 'completed')}
        ${entry('kitchen', 'max', 'Rent', 9876543200, LONG_NAME, daysAgo(400), 'pending_reimbursement')}
    `);
    await page.reload();
    await openApp(page);
    return categories;
}

async function askTheAgent(page: Page) {
    await page.getByRole('link', { name: /Agent/ }).click();
    await page.getByPlaceholder(/Paste notes/).fill('a few corrections');
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(entries(page).first()).toBeVisible();
}

const entries = (page: Page) => page.getByRole('list', { name: 'What will happen if you approve' }).getByRole('listitem');

/** What a screen reader reads out for each entry. */
const sentences = (page: Page) => entries(page).evaluateAll((items) => items.map((item) =>
    [...item.children].filter((child) => child.getAttribute('aria-hidden') !== 'true').map((child) => child.textContent).join(' | ')));

/** The words and buttons on the card that run out of their box, with the text `size` times as large. */
async function runsOut(page: Page, size: number) {
    await page.addStyleTag({ content: '* { transition: none !important; }' }); // or a button is measured before it has grown
    return page.getByRole('button', { name: 'check Approve' }).evaluate((approve, size) => {
        const card = approve.closest('.rounded-2xl')!;
        const all = [...card.querySelectorAll<HTMLElement>('*')];
        all.forEach((element) => { element.style.fontSize = ''; });
        const sizes = all.map((element) => parseFloat(getComputedStyle(element).fontSize));
        all.forEach((element, i) => { element.style.fontSize = `${sizes[i] * size}px`; });

        const out: string[] = [];
        const check = (name: string, inner: DOMRect, outer: DOMRect) => {
            if (inner.width > 0 && (inner.left < outer.left - 0.5 || inner.right > outer.right + 0.5)) out.push(name);
        };
        for (const button of card.querySelectorAll('button')) check(`button ${button.textContent}`, button.getBoundingClientRect(), card.getBoundingClientRect());
        const words = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        while (words.nextNode()) {
            const element = words.currentNode.parentElement!;
            if (element.closest('.sr-only')) continue;
            const range = document.createRange();
            range.selectNodeContents(words.currentNode);
            check(words.currentNode.textContent!, range.getBoundingClientRect(), (element.closest('li, button') ?? card).getBoundingClientRect());
        }
        return out;
    }, size);
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

for (const width of [320, 360]) {
    test.describe(`at ${width}px`, () => {
        test.use({ viewport: { width, height: 800 } });

        test('several entries with long names and large amounts are readable, also with larger text', async ({ page }, testInfo) => {
            const categories = await openPot(page, 'JPY');
            await mockAiApi(page, [
                toolCalls(
                    { toolName: 'createCategoryChangeRequest', input: { name: 'Presents and celebrations', icon: '🎁' } },
                    { toolName: 'createTransactionChangeRequest', input: {
                        type: 'EXPENSE', amount: 98_765_432, merchant: LONG_NAME, description: 'Donaudampfschifffahrtsgesellschaft',
                        categoryId: categories.Groceries, memberId: 'max', date: daysAgo(1),
                    } },
                    { toolName: 'updateTransactionChangeRequest', input: {
                        transactionId: 'coffee', amount: 123_456_789, merchant: LONG_NAME, description: LONG_NAME,
                        categoryId: categories.Utilities, memberId: 'max', date: daysAgo(40),
                    } },
                    { toolName: 'deleteTransactionChangeRequest', input: { transactionId: 'kitchen' } },
                ),
                toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Corrections for the whole of December' } }),
                text('Done.'),
            ]);
            await askTheAgent(page);

            await expect(entries(page)).toHaveCount(4);
            expect(await sentences(page)).toEqual([
                'Will be added: new category Presents and celebrations.',
                expect.stringMatching(/^Will be added: The Really Long Name .*, ¥98,765,432, Yesterday 31 Dec 2026, Groceries, paid by Maximiliana.*\.$/),
                expect.stringMatching(/^Will be changed: Coffee, .*; name from Coffee to The Really Long Name .*, amount from ¥\d+ to ¥123,456,789, date from Yesterday 31 Dec 2026 to .*\.$/),
                expect.stringMatching(/^Will be deleted: The Really Long Name .*, ¥98,765,432, .*, not paid back yet\.$/),
            ]);
            expect(await runsOut(page, 1)).toEqual([]);
            await attachScreenshot(page, testInfo, `${width}-proposal-card`);
            expect(await runsOut(page, 1.3)).toEqual([]);
            await attachScreenshot(page, testInfo, `${width}-proposal-card-larger-text`);
        });
    });
}

test('entries changed and deleted while the card waits are shown as they are now, and approving writes only what it shows', async ({ page }, testInfo) => {
    await openPot(page, 'GBP');
    await mockAiApi(page, [
        toolCalls(
            { toolName: 'updateTransactionChangeRequest', input: { transactionId: 'coffee', amount: 5.5 } },
            { toolName: 'updateTransactionChangeRequest', input: { transactionId: 'kitchen', amount: 12 } },
        ),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Two corrections' } }),
        text('Done.'),
    ]);
    await askTheAgent(page);
    await expect(entries(page).first()).toContainText('£4.50');

    await page.getByRole('link', { name: /Home/ }).click();
    await execute(page, `
        UPDATE transactions SET amount = 600 WHERE id = 'coffee';
        UPDATE transactions SET deleted_at = '2026-12-01T10:00:00.000Z' WHERE id = 'kitchen';
    `);
    await page.getByRole('link', { name: /Agent/ }).click();

    await expect(entries(page).first()).toContainText('This entry was changed after the AI suggested this.');
    expect(await sentences(page)).toEqual([
        expect.stringMatching(/^Will be changed: Coffee, £6\.00, .*; amount from £6\.00 to £5\.50\. This entry was changed/),
        expect.stringMatching(/^Nothing will change: .* This entry is already deleted\.$/),
    ]);
    await attachScreenshot(page, testInfo, 'proposal-card-changed-since');
    await page.getByRole('button', { name: 'check Approve' }).click();

    await expect.poll(() => query(page, 'SELECT id, amount, deleted_at IS NOT NULL AS deleted FROM transactions ORDER BY id')).toEqual([
        { id: 'coffee', amount: 550, deleted: 0 },
        { id: 'kitchen', amount: 9876543200, deleted: 1 },
    ]);
    expect(await wrongBalances(page)).toEqual([]);
});
