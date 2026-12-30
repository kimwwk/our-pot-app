/**
 * Amounts stay inside their box when the user makes the font larger in Android's settings.
 *
 * Android's WebView multiplies every font size of the page by that setting. No desktop browser does,
 * so only this test can check it. FitText.tsx takes it into account.
 */
import fs from 'fs';
import { test, expect, type AndroidDevice, type Locator, type Page } from '@playwright/test';
import { connectDevice, execute, install, launch, requiredEnv, stop, uninstall } from './app';
import { failOnCrashAndSaveDiagnostics, keepWholeLog } from './diagnostics';
import { putPhoneBack, setUpScreen } from './play-pictures/phone';
import { phoneDay } from './play-pictures/pot';
import { balanceHeading } from '../ui';

/** The default, the largest up to Android 13, and the largest since Android 14. */
const FONT_SCALES = [1, 1.3, 2];

const POTS = [
    { name: 'Toronto', currency: 'CAD', putIn: 1_000, spent: 600, balance: 'CA$400.00', total: '-CA$600.00' }, // the widest for its length
    { name: 'London', currency: 'GBP', putIn: 3_000, spent: 1_800, balance: '£1,200.00', total: '-£1,800.00' },
    { name: 'Tokyo', currency: 'JPY', putIn: 3_000_000, spent: 1_800_000, balance: '¥1,200,000', total: '-¥1,800,000' },
    { name: 'New house', currency: 'CAD', putIn: 1_000, spent: 12_346_678.9, balance: '-CA$12,345,678.90', total: '-CA$12,346,678.90' },
    { name: 'Road trip', currency: 'USD', putIn: 3_000, spent: 1_800, balance: 'US$1,200.00', total: '-US$1,800.00' },
];

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    await addPots(await launch(device));
    await stop(device);
    await setUpScreen(device, 360);
});

test.afterEach(async ({}, testInfo) => {
    await failOnCrashAndSaveDiagnostics(testInfo);
    await stop(device);
});

test.afterAll(async () => {
    await device.shell('settings put system font_scale 1.0');
    await putPhoneBack(device);
    await device?.close();
});

async function addPots(page: Page) {
    const today = await phoneDay(page, 0);
    const created = '2026-01-01T09:00:00.000Z';
    await execute(page, POTS.flatMap(({ name, currency, putIn, spent }, i) => {
        const entry = (type: string, amount: number) => `INSERT INTO transactions (id, account_id, member_id, type, amount, merchant, description, date, created_at, updated_at)
            VALUES ('font-${type}-${i}', 'font-pot-${i}', 'font-kitty-${i}', '${type}', ${Math.round(amount * 100)}, 'Entry', 'Entry', '${today}', '${created}', '${created}');`;
        return [
            `INSERT INTO accounts (id, name, emoji, currency, balance, created_at, updated_at) VALUES ('font-pot-${i}', '${name}', 'lucide:house', '${currency}', 0, '${created}', '${created}');`,
            `INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at) VALUES ('font-kitty-${i}', 'font-pot-${i}', 'The Pot', 'owner', 1, '${created}', '${created}');`,
            entry('DEPOSIT', putIn),
            entry('EXPENSE', spent),
        ];
    }).join('\n'));
}

/** Every amount on the screen that shrinks to fit its box: FitText.tsx. */
const shrinkingAmounts = (page: Page) => page.getByRole('main').locator('span.\\@container > span');

const measure = (amounts: Locator) => amounts.evaluateAll(async (lines) => {
    await document.fonts.ready;
    return lines.map((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        return {
            amount: line.textContent,
            fontSize: parseFloat(getComputedStyle(line).fontSize),
            width: range.getBoundingClientRect().width,
            box: line.parentElement!.getBoundingClientRect().width,
        };
    });
});

/** Once the amounts are there: "--" is shown until then. */
async function expectAmountsFit(page: Page, screen: string, total: string) {
    await expect(shrinkingAmounts(page).filter({ hasText: total })).toBeVisible();
    const amounts = await measure(shrinkingAmounts(page));
    expect(amounts.length, `amounts on ${screen}`).toBe(3);
    for (const { amount, width, box } of amounts) expect.soft(width, `the width of ${amount} on ${screen}`).toBeLessThanOrEqual(box);
    return amounts;
}

async function screenshot(name: string) {
    await new Promise((resolve) => setTimeout(resolve, 1_000)); // the emulator's screen lags behind the page
    fs.writeFileSync(test.info().outputPath(`${name}.png`), await device.screenshot());
}

/** By name in the list of pots, which can be longer than the screen with a large font. */
async function openPot(page: Page, name: string) {
    await page.getByRole('button', { name: /Current Pot/i }).click();
    await page.getByRole('button', { name: new RegExp(`^${name} `) }).dispatchEvent('click');
}

test('amounts fit their box at every font size of the phone', async () => {
    const atDefault: Record<string, number> = {};
    for (const scale of FONT_SCALES) {
        await device.shell(`settings put system font_scale ${scale}`);
        const page = await launch(device);
        const label = page.getByRole('main').getByText('Total Balance');
        expect(await label.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)), 'the page has the font size of the phone').toBeCloseTo(14 * scale, 1);

        for (const { name, balance, total } of POTS) {
            await openPot(page, name);
            await expect(balanceHeading(page)).toHaveText(balance);
            const [{ fontSize }] = await expectAmountsFit(page, `Home at ${scale}`, total);
            atDefault[balance] ??= fontSize;
            expect.soft(fontSize, `${balance} is not smaller at ${scale} than at the default`).toBeGreaterThanOrEqual(atDefault[balance] - 0.1);
            await screenshot(`${scale}-${name.replace(' ', '-')}-home`);

            await page.getByRole('link', { name: /Transactions/ }).click();
            await expectAmountsFit(page, `Transactions at ${scale}`, total);
            await screenshot(`${scale}-${name.replace(' ', '-')}-transactions`);
            await page.getByRole('link', { name: /Home/ }).click();
        }
        await stop(device);
    }
});
