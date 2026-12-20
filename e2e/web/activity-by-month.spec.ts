/**
 * A big, long-running pot: the Transactions tab shows every entry of a busy
 * month, and its month slider reaches back to the oldest entry, at the
 * narrowest common phone width. Screenshots are attached to the report.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { execute, openApp, query } from './app';

test.use({ viewport: { width: 360, height: 780 } });

const BUSY_MONTH_ENTRIES = 250;
const OLDEST_MONTHS_BACK = 14;

const pad = (n: number) => String(n).padStart(2, '0');

/** A day `monthsBack` months before this one, as the app stores it (YYYY-MM-DD on the phone's calendar). */
function day(monthsBack: number, dayOfMonth: number) {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth() - monthsBack, dayOfMonth);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The name of the slider's button for the month `monthsBack` months before this one, e.g. "Oct 2025". */
function monthName(monthsBack: number) {
    const now = new Date();
    const month = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
    return new RegExp(`^${month.toLocaleDateString('en-US', { month: 'short' })}\\s*${month.getFullYear()}$`);
}

function monthButton(page: Page, monthsBack: number) {
    return page.getByRole('button', { name: monthName(monthsBack) });
}

/** A yen pot with a busy month (this one) and entries from more than a year ago. */
async function fillBigPot(page: Page) {
    const [pot] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const stamp = new Date().toISOString();
    const row = (id: string, type: string, amount: number, name: string, date: string) =>
        `INSERT INTO transactions (id, account_id, member_id, type, amount, merchant, description, date, status, created_at, updated_at)
         VALUES ('${id}', '${pot.id}', '${kitty.id}', '${type}', ${amount * 100}, '${name}', '${name}', '${date}', 'completed', '${stamp}', '${stamp}');`;

    const daysSoFar = Math.min(new Date().getDate(), 28);
    const rows = Array.from({ length: BUSY_MONTH_ENTRIES }, (_, i) =>
        row(`tx-busy-${i}`, 'EXPENSE', 480, `Konbini ${i + 1}`, day(0, (i % daysSoFar) + 1)));
    rows.push(
        row('tx-old-1', 'DEPOSIT', 300000, 'First top-up', day(OLDEST_MONTHS_BACK, 1)),
        row('tx-old-2', 'EXPENSE', 12800, 'Ferry tickets', day(OLDEST_MONTHS_BACK, 9)),
        row('tx-old-3', 'EXPENSE', 4500, 'Lantern festival', day(OLDEST_MONTHS_BACK, 28)),
    );
    await execute(page, `UPDATE accounts SET currency = 'JPY';\n${rows.join('\n')}`);
    await page.reload();
    await openApp(page);
}

/** A screenshot once animations and scrolling have stopped. */
async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    let last = '';
    await expect.poll(async () => {
        const now = await page.evaluate(() => JSON.stringify([window.scrollY, ...[...document.querySelectorAll('*')].map((el) => el.scrollLeft).filter(Boolean)]));
        const settled = now === last;
        last = now;
        return settled;
    }, { intervals: [200], timeout: 10_000 }).toBe(true);
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('a busy month shows all its entries and the slider reaches the oldest month', async ({ page }, testInfo) => {
    await openApp(page);
    await fillBigPot(page);

    await page.getByRole('link', { name: /Transactions/ }).click();

    // This month is selected and in view, with every one of its 250 entries and its totals.
    await expect(monthButton(page, 0)).toBeInViewport();
    await expect(page.getByText(/^Konbini \d+$/)).toHaveCount(BUSY_MONTH_ENTRIES);
    // Spent, and the month's balance with nothing funded.
    await expect(page.getByText('-¥120,000')).toHaveCount(2);
    await attachScreenshot(page, testInfo, '360-busy-month');

    await page.getByText(`Konbini ${BUSY_MONTH_ENTRIES}`, { exact: true }).scrollIntoViewIfNeeded();
    await attachScreenshot(page, testInfo, '360-busy-month-end-of-list');
    await page.evaluate(() => window.scrollTo(0, 0));

    // The slider starts at the oldest entry's month, more than a year back, and ends five months from now.
    const sliderMonths = page.getByRole('button', { name: /^[A-Z][a-z]{2}\s*\d{4}$/ });
    await expect(sliderMonths).toHaveCount(OLDEST_MONTHS_BACK + 1 + 5);
    await expect(sliderMonths.first()).toHaveAccessibleName(monthName(OLDEST_MONTHS_BACK));
    await expect(sliderMonths.last()).toHaveAccessibleName(monthName(-5));

    await monthButton(page, OLDEST_MONTHS_BACK).click();
    await expect(monthButton(page, OLDEST_MONTHS_BACK)).toBeInViewport();

    await expect(page.getByText('Ferry tickets')).toBeVisible();
    await expect(page.getByText('Lantern festival')).toBeVisible();
    await expect(page.getByText('First top-up')).toBeVisible();
    await expect(page.getByText(/^Konbini \d+$/)).toHaveCount(0);
    await expect(page.getByText('-¥17,300')).toBeVisible();
    await expect(page.getByText('+¥300,000')).toHaveCount(2); // funded, and the top-up itself
    await expect(page.getByText('¥282,700')).toBeVisible();
    await attachScreenshot(page, testInfo, '360-oldest-month');

    // A month in between with no entries is empty, not stale.
    await monthButton(page, 6).click();
    await expect(page.getByText('No Transactions Yet')).toBeVisible();
});
