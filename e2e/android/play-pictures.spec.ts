/**
 * Takes the six screenshots for Google Play on the real app, in one go on one pot, so the
 * numbers agree between them. Not part of a pull request's checks. To run it:
 *   gh workflow run android-smoke.yml --ref develop -f tests=play-pictures -R kimwwk/our-pot-app
 * The plain screenshots are in the run's artifact android-smoke-report-34. Then
 * play-pictures/captions.mjs puts the captions on them. The finished ones are in
 * google-play/listing/en-US/phone-screenshots.
 */
import fs from 'fs';
import path from 'path';
import { test, expect, type AndroidDevice, type Locator, type Page } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, requiredEnv } from './app';
import { balanceHeading } from '../ui';
import { mockAiApi, toolCalls, text } from '../web/ai-mock';
import { keepWholeLog, failOnCrashAndSaveDiagnostics } from './diagnostics';
import { addOtherPots, fillPot, phoneDay } from './play-pictures/pot';
import { putPhoneBack, setDate, setUpScreen } from './play-pictures/phone';

/**
 * Notes like these went to the real AI three times each. Dates, amounts and payers were right every
 * time; once in three the cat litter was named Sam.
 */
const NOTE = 'Groceries 82.40 yesterday';
const LONGER_NOTE = 'Takeaway 36.50 and bus tickets 12.80 from the pot, Sam paid 45.90 for cat litter';

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
});

test.afterEach(async ({}, testInfo) => {
    await failOnCrashAndSaveDiagnostics(testInfo);
});

test.afterAll(async () => {
    await putPhoneBack(device);
    await device?.close();
});

async function screenshot(page: Page, name: string) {
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await page.waitForTimeout(1_000); // cards slide in
    const file = test.info().outputPath(`${name}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await device.screenshot());
}

const openTab = (page: Page, name: RegExp) => page.getByRole('link', { name }).click();

/** Start the app again, on a screen this many dp wide. */
async function restart(width: number) {
    await stop(device);
    await setUpScreen(device, width);
    const page = await launch(device);
    // The emulator's WebView (Chromium 113) skips the app's blur, and shows its soft glow as a hard
    // disc. The ones that phones get from Google Play now draw it like this.
    await page.addStyleTag({ content: [40, 80].map((size) => `.blur-\\[${size}px\\] { filter: blur(${size}px) }`).join('\n') });
    await page.waitForTimeout(5_000); // after a start, the emulator shows old frames for some seconds
    return page;
}

/** Scroll until this is just under the status bar, so that the row of modes above it is out of the picture. */
async function scrollToTop(item: Locator, top = 44) {
    await item.evaluate((element, top) => window.scrollBy(0, element.getBoundingClientRect().top - top), top);
}

const scrollToStart = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));

test('the screenshots for Google Play', async () => {
    await setDate(device);
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    let page = await launch(device);
    await fillPot(page);
    await addOtherPots(page);

    // Not in the set while Dictate, next to the note, only says "coming soon".
    page = await restart(320);
    await openTab(page, /Agent/);
    await page.getByPlaceholder(/Paste notes/).fill(LONGER_NOTE);
    await page.getByPlaceholder(/Paste notes/).blur();
    await scrollToTop(page.locator('div.bg-card', { has: page.getByPlaceholder(/Paste notes/) }));
    await screenshot(page, 'not-used/note');

    page = await restart(412);
    const [groceries] = await query(page, `SELECT c.id FROM categories c JOIN accounts a ON a.id = c.account_id WHERE a.name = 'Home' AND c.name = 'Groceries'`);
    await openTab(page, /Agent/);
    await page.getByPlaceholder(/Paste notes/).fill(NOTE);
    // What the real AI (gpt-5.4-mini) answered to this note on 19 December 2026.
    const yesterday = await phoneDay(page, 1);
    await mockAiApi(page, [
        toolCalls({ toolName: 'getCategories', input: {} }),
        toolCalls({ toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 82.4, description: 'Groceries', categoryId: groceries.id, date: yesterday } }),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Add groceries expense', description: `Proposed a groceries expense for CAD 82.40 dated ${yesterday} (yesterday), paid from the pot.` } }),
        text('Done.'),
    ]);
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByRole('button', { name: 'check Approve' })).toBeVisible();
    await scrollToTop(page.locator('div.bg-card', { hasText: 'Original Note' }), 34);
    await screenshot(page, '1-card');

    await page.getByRole('button', { name: 'check Approve' }).click();
    await expect(page.getByText('Parsed entries will appear here for review')).toBeVisible();
    await openTab(page, /Transactions/);
    await expect(page.getByText('Coffee beans')).toBeVisible();
    await scrollToTop(page.getByRole('button', { name: 'Previous month' }).locator('..'), 34);
    await screenshot(page, '4-transactions');

    page = await restart(336); // so that Home ends above its buttons: Voice does not work yet
    await expect(balanceHeading(page)).toHaveText('CA$212.70');
    await scrollToStart(page);
    await screenshot(page, '2-home');

    const people = page.locator('div.space-y-3', { has: page.getByRole('heading', { name: 'Members' }) });
    await expect(people.getByText('Alex', { exact: true }).locator('..')).toContainText('CA$600.00');
    await expect(people.getByText('Mia', { exact: true }).locator('..')).toContainText('CA$525.00');
    await expect(people.getByText('Sam', { exact: true }).locator('..')).toContainText('LowCA$375.00');
    await expect(people.getByText('Needs to top up CA$54.10')).toBeVisible();
    await scrollToTop(people, 28); // the buttons above it stay out: Voice does not work yet
    await screenshot(page, '3-members');

    await scrollToStart(page);
    await page.getByRole('button', { name: /Current Pot/i }).click();
    await expect(page.getByText('CA$212.70 · 3 members')).toBeVisible();
    await expect(page.getByText('€328.40 · 4 members')).toBeVisible();
    await screenshot(page, '5-pots');

    page = await restart(360);
    await openTab(page, /Settings/);
    await page.getByRole('button', { name: /Backup Database/ }).click();
    await page.getByRole('button', { name: 'Create Backup' }).click();
    await expect(page.getByText('Backup created successfully')).toBeVisible();
    await screenshot(page, '6-backup');
});
