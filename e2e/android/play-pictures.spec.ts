/**
 * Takes the seven screenshots for Google Play on the real app, in one go on one pot, so the
 * numbers agree between them. Not part of a pull request's checks. To run it:
 *   gh workflow run android-smoke.yml --ref develop -f tests=play-pictures -R kimwwk/our-pot-app
 * The pictures are in the run's artifact android-smoke-report-34.
 */
import fs from 'fs';
import { test, expect, type AndroidDevice, type Locator, type Page } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, requiredEnv } from './app';
import { balanceHeading } from '../ui';
import { mockAiApi, toolCalls, text } from '../web/ai-mock';
import { keepWholeLog, saveDiagnosticsOnFailure } from './diagnostics';
import { addOtherPots, fillPot, phoneDay } from './play-pictures/pot';
import { putPhoneBack, setUpScreen } from './play-pictures/phone';

const NOTE = 'Groceries 82.40 yesterday';

let device: AndroidDevice;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
});

test.afterEach(async ({}, testInfo) => {
    await saveDiagnosticsOnFailure(testInfo);
});

test.afterAll(async () => {
    await putPhoneBack(device);
    await device?.close();
});

async function screenshot(page: Page, name: string) {
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await page.waitForTimeout(1_000); // cards slide in
    fs.writeFileSync(test.info().outputPath(`${name}.png`), await device.screenshot());
}

const openTab = (page: Page, name: RegExp) => page.getByRole('link', { name }).click();

/** Start the app again, on a screen this many dp wide. */
async function restart(width: number) {
    await stop(device);
    await setUpScreen(device, width);
    return launch(device);
}

/** Scroll until this is just under the status bar, so that the row of modes above it is out of the picture. */
async function scrollToTop(item: Locator) {
    await item.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 44));
}

test('the screenshots for Google Play', async () => {
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    let page = await launch(device);
    await fillPot(page);
    await addOtherPots(page);

    page = await restart(320);
    await openTab(page, /Agent/);
    await page.getByPlaceholder(/Paste notes/).fill(NOTE);
    await page.getByPlaceholder(/Paste notes/).blur();
    await scrollToTop(page.locator('div.bg-card', { has: page.getByPlaceholder(/Paste notes/) }));
    await screenshot(page, '4-note');

    page = await restart(400);
    const [groceries] = await query(page, `SELECT c.id FROM categories c JOIN accounts a ON a.id = c.account_id WHERE a.name = 'Home' AND c.name = 'Groceries'`);
    await openTab(page, /Agent/);
    await page.getByPlaceholder(/Paste notes/).fill(NOTE);
    await mockAiApi(page, [
        toolCalls({ toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 82.4, description: 'Groceries', categoryId: groceries.id, date: await phoneDay(page, 1) } }),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Add grocery expense' } }),
        text('Done.'),
    ]);
    await page.getByRole('button', { name: /Parse/ }).click();
    await expect(page.getByRole('button', { name: 'check Approve' })).toBeVisible();
    await scrollToTop(page.locator('div.bg-card', { hasText: 'Original Note' }));
    await screenshot(page, '1-card');

    await page.getByRole('button', { name: 'check Approve' }).click();
    await expect(page.getByText('Parsed entries will appear here for review')).toBeVisible();
    await openTab(page, /Home/);
    await expect(balanceHeading(page)).toHaveText('$212.70');
    console.log(await page.evaluate(() => [...document.querySelectorAll('[class*=blur]')].map((e) => [e.className.slice(0, 60), getComputedStyle(e).filter, getComputedStyle(e).backdropFilter])), await page.evaluate(() => navigator.userAgent));
    await screenshot(page, '2-home');

    await openTab(page, /Transactions/);
    await expect(page.getByText('Coffee beans')).toBeVisible();
    await scrollToTop(page.getByRole('button', { name: 'Previous month' }).locator('..'));
    await screenshot(page, '5-transactions');

    await openTab(page, /Home/);
    await page.getByRole('button', { name: /Current Pot/i }).click();
    await expect(page.getByText('€328.40')).toBeVisible();
    await screenshot(page, '6-pots');

    page = await restart(360);
    await openTab(page, /Members/);
    await expect(page.getByRole('button', { name: 'Alex has $256.35 left: put in $900.00, used $643.65.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sam needs to put in $43.65: put in $600.00, used $643.65.' })).toBeVisible();
    await screenshot(page, '3-members');

    await openTab(page, /Settings/);
    await page.getByRole('button', { name: /Backup Database/ }).click();
    await page.getByRole('button', { name: 'Create Backup' }).click();
    await expect(page.getByText('Backup created successfully')).toBeVisible();
    await screenshot(page, '7-backup');
});
