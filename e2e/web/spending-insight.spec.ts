/**
 * The "Daily Avg" box on Home's Spending Insight, at narrow phone widths, as in 2.1.1:
 * the box gets a second line when it does not fit beside the title, never a third, and
 * the title does not run into it. Screenshots are attached to the report.
 */
import { test, expect, type Page } from '@playwright/test';
import { execute, openApp, query } from './app';

const WIDTHS = [320, 360, 390];

/** Ten days, from 1 to 10 December, with this much spent on average. */
async function fillPot(page: Page, currency: string, dailyAvg: number) {
    const [pot] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const row = (id: string, type: string, amount: number, date: string) =>
        `INSERT INTO transactions (id, account_id, member_id, type, amount, merchant, description, date, status, created_at, updated_at)
            VALUES ('${id}', '${pot.id}', '${kitty.id}', '${type}', ${Math.round(amount * 100)}, 'Entry', 'Entry', '${date}', 'completed', '${date}T12:00:00.000Z', '${date}T12:00:00.000Z');`;
    await execute(page, `UPDATE accounts SET currency = '${currency}';
        ${row('in', 'DEPOSIT', dailyAvg * 15, '2026-12-01')}
        ${row('out', 'EXPENSE', dailyAvg * 10, '2026-12-10')}`);
    await page.reload();
    await openApp(page);
}

/** How the box and the title beside it are laid out. */
const layout = (page: Page) => page.evaluate(() => {
    const title = [...document.querySelectorAll('h3')].find((heading) => heading.textContent === 'Spending Insight')!;
    const card = title.closest('.rounded-3xl')!;
    const words = [...card.querySelectorAll('span')].filter((span) => span.childElementCount === 0);
    const label = words.find((span) => span.textContent === 'Daily Avg')!;
    const box = label.closest('.rounded-lg')!;
    const amount = words.find((span) => box.contains(span) && span !== label)!;
    const lines = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()].filter((rect) => rect.width > 0);
    };
    const count = (element: Element) => new Set(lines(element).map((rect) => Math.round(rect.bottom))).size;
    const [edge, inner] = [card.getBoundingClientRect(), box.getBoundingClientRect()];
    return {
        labelLines: count(label),
        amountLines: count(amount),
        boxLines: new Set([...lines(label), ...lines(amount)].map((rect) => Math.round(rect.bottom))).size,
        titleToBox: inner.left - Math.max(...lines(title).map((rect) => rect.right)),
        boxToCardEdge: Math.round(edge.right - inner.right),
        amountInBox: lines(amount).every((rect) => rect.left >= inner.left && rect.right <= inner.right),
    };
});

// `clear` is a little under the space between title and box that 2.1.1 leaves at 320px, its narrowest.
for (const { shown, currency, dailyAvg, clear } of [
    { shown: '£142.50', currency: 'GBP', dailyAvg: 142.5, clear: 15 },
    { shown: '¥98,765,432', currency: 'JPY', dailyAvg: 98_765_432, clear: 5 },
]) {
    test(`a daily average of ${shown} goes under its label and stays clear of the title`, async ({ page }, testInfo) => {
        await openApp(page);
        await fillPot(page, currency, dailyAvg);
        await expect(page.getByText(shown, { exact: true })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 780 });
            const { titleToBox, ...box } = await layout(page);
            expect(box, `at ${width}px`).toEqual({ labelLines: 1, amountLines: 1, boxLines: 2, boxToCardEdge: 21, amountInBox: true });
            expect(titleToBox, `space between the title and the box at ${width}px`).toBeGreaterThan(clear);
            const path = testInfo.outputPath(`daily-avg-${width}.png`);
            await page.screenshot({ path });
            await testInfo.attach(`daily-avg-${width}`, { path, contentType: 'image/png' });
        }
    });
}

test('a daily average that fits beside the title at 390px stays on one line', async ({ page }) => {
    await openApp(page);
    await fillPot(page, 'GBP', 16.61);
    await expect(page.getByText('£16.61', { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.setViewportSize({ width: 390, height: 780 });

    const { titleToBox, ...box } = await layout(page);
    expect(box).toEqual({ labelLines: 1, amountLines: 1, boxLines: 1, boxToCardEdge: 21, amountInBox: true });
    expect(titleToBox).toBeGreaterThan(0);
});
