/**
 * The phone's keyboard must not cover the text box that the user types in (BUG-001).
 *
 * Opens the real on-screen keyboard with a tap on each kind of text box, types, and compares where
 * the box and the keyboard are on the screen. The screenshots are in the run's artifact.
 */
import fs from 'fs';
import { test, expect, type AndroidDevice, type Locator, type Page } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, query, requiredEnv } from './app';
import { keepWholeLog, failOnCrashAndSaveDiagnostics } from './diagnostics';
import { putPhoneBack, setUpScreen } from './play-pictures/phone';
import { addExpense } from '../ui';
import { mockAiApi, toolCalls, text } from '../web/ai-mock';

/** In dp. A narrow phone, where the least room is left above the keyboard. */
const WIDTH = 360;

let device: AndroidDevice;
let page: Page;
/** Of the page while the keyboard is closed. */
let fullHeight: number;

test.beforeAll(async () => {
    device = await connectDevice();
    await keepWholeLog();
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    await addExpense(await launch(device), { amount: '4', merchant: 'Corner Store', category: 'Groceries' });
    await stop(device);
    // An emulator has a hardware keyboard, and Android then shows none on the screen. From here on the tests
    // tap like a finger to type: Playwright's clicks can miss while the page makes room for the keyboard.
    await device.shell('settings put secure show_ime_with_hard_keyboard 1');
    await setUpScreen(device, WIDTH);
    // The emulator of Android 10 has a smaller screen than asked for.
    const pixels = (await device.screenshot()).readUInt32BE(16); // the width in a PNG's header
    await device.shell(`wm density ${Math.round(pixels / WIDTH * 160)}`);
});

test.beforeEach(async () => {
    page = await launch(device);
    fullHeight = await windowHeight();
});

test.afterEach(async ({}, testInfo) => {
    await failOnCrashAndSaveDiagnostics(testInfo);
    await stop(device);
});

test.afterAll(async () => {
    // Back to none, for the tests that run after this one.
    await device.shell('settings put secure show_ime_with_hard_keyboard 0');
    await putPhoneBack(device);
    await device?.close();
});

/** Where the keyboard starts, in pixels from the top of the screen. Undefined while it is closed. */
async function keyboardTop(): Promise<number | undefined> {
    const shown = (await device.shell('dumpsys input_method')).toString().includes('mInputShown=true');
    if (!shown) return undefined;
    const keyboard = (await device.shell('dumpsys window -a InputMethod')).toString();
    const touchable = /touchable region=SkRegion\(\(\d+,(\d+),/.exec(keyboard);
    const top = Number(touchable?.[1]);
    const screen = await page.evaluate(() => window.screen.height * window.devicePixelRatio);
    return top < screen * 0.75 ? top : undefined; // lower down it is only an empty strip
}

/** The top and bottom of the box on the phone's screen, in pixels. The app's page fills the screen from the top. */
const placeOnScreen = (box: Locator) => box.evaluate((element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    const view = window.visualViewport!;
    const pixels = view.scale * window.devicePixelRatio;
    return {
        x: Math.round(((left + right) / 2 - view.offsetLeft) * pixels),
        top: Math.round((top - view.offsetTop) * pixels),
        bottom: Math.round((bottom - view.offsetTop) * pixels),
    };
});

/** Whether something of the app itself, such as the bottom bar, lies over the box. */
const isCoveredByApp = (box: Locator) => box.evaluate((element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return [top + 2, (top + bottom) / 2, bottom - 2].some((y) => document.elementFromPoint((left + right) / 2, y) !== element);
});

async function screenshot(name: string) {
    fs.writeFileSync(test.info().outputPath(`${name}.png`), await device.screenshot());
}

const windowHeight = () => page.evaluate(() => window.innerHeight);

async function keyboardIsOpen() {
    await expect.poll(keyboardTop, { message: 'the keyboard opens' }).toBeDefined();
}

async function keyboardIsClosed() {
    await expect.poll(keyboardTop, { message: 'the keyboard closes' }).toBeUndefined();
    await expect.poll(windowHeight, { message: 'the page is as high as before' }).toBe(fullHeight);
}

/** Wait until the page keeps its height and the item its place: sheets slide in, and the page scrolls to a box. */
async function standsStill(item: Locator) {
    let last = '';
    let timesTheSame = 0;
    await expect.poll(async () => {
        const now = JSON.stringify([await windowHeight(), await placeOnScreen(item)]);
        timesTheSame = now === last ? timesTheSame + 1 : 0;
        last = now;
        return timesTheSame;
    }, { message: 'the page stands still', intervals: [250] }).toBeGreaterThanOrEqual(3);
}

async function tap(item: Locator) {
    await standsStill(item);
    const { x, top, bottom } = await placeOnScreen(item);
    await device.shell(`input tap ${x} ${Math.round((top + bottom) / 2)}`);
}

async function closeKeyboard() {
    await device.shell('input keyevent KEYCODE_BACK'); // the first one closes only the keyboard
    await keyboardIsClosed();
}

/** Tap the box, and type with the keyboard open. */
async function typeInto(box: Locator) {
    await tap(box);
    await keyboardIsOpen();
    await device.shell('input text Milk');
    await expect(box).toHaveValue('Milk');
    await standsStill(box);
}

/** Type, and check that the box is in sight. Then close the keyboard. */
async function typeAndCheck(box: Locator, name: string) {
    await box.scrollIntoViewIfNeeded();
    if (await box.evaluate((element) => element === document.activeElement)) {
        await keyboardIsOpen(); // by itself, for a box with autofocus
        await closeKeyboard();
    }
    await standsStill(box);
    await screenshot(`${name}-1-closed`);

    await typeInto(box);
    await screenshot(`${name}-2-typing`);

    const softly = expect.configure({ soft: true });
    await softly.poll(async () => (await placeOnScreen(box)).top, { message: `${name}: the top of the box is on the screen` }).toBeGreaterThanOrEqual(0);
    await softly.poll(async () => (await keyboardTop())! - (await placeOnScreen(box)).bottom, { message: `${name}: the box ends above the keyboard` }).toBeGreaterThanOrEqual(0);
    await softly.poll(() => isCoveredByApp(box), { message: `${name}: the app covers the box` }).toBe(false);

    await closeKeyboard();
    await standsStill(box);
    await screenshot(`${name}-3-closed-again`);
}

/** The AI's answer to the next note. */
async function suggestMilk() {
    const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
    await mockAiApi(page, [
        toolCalls({ toolName: 'getCategories', input: {} }),
        toolCalls({ toolName: 'createTransactionChangeRequest', input: { type: 'EXPENSE', amount: 4, description: 'Milk', categoryId: groceries.id, date: '2026-12-01' } }),
        toolCalls({ toolName: 'confirmChangeSet', input: { title: 'Add milk', description: 'One expense, paid from the pot.' } }),
        text('Done.'),
    ]);
}

test('the note for the AI, and the changes asked of it', async () => {
    await page.getByRole('link', { name: /Agent/ }).click();
    const note = page.getByPlaceholder(/Paste notes/);
    await typeAndCheck(note, 'ai-note');

    await suggestMilk();
    await page.getByRole('button', { name: /Parse/ }).click();
    await page.getByRole('button', { name: /Request Changes/ }).click();
    await typeAndCheck(page.getByPlaceholder(/Tell the AI what to change/), 'ai-changes');
});

/** The form starts with the app's own number pad over it. */
async function openExpenseForm() {
    await page.getByRole('button', { name: /Expense/ }).click();
    await page.getByRole('button', { name: '4', exact: true }).click();
    await page.getByRole('button', { name: 'Done' }).click();
}

test('the merchant of an expense', async () => {
    await openExpenseForm();
    await typeAndCheck(page.getByPlaceholder('Where did you spend?'), 'expense-merchant');
});

test('the note of an expense', async () => {
    await openExpenseForm();
    await page.getByRole('button', { name: 'More options' }).click();
    await typeAndCheck(page.getByPlaceholder('Add details...'), 'expense-note');
});

test('the note of an expense that is edited', async () => {
    await page.getByText('Corner Store').click();
    await page.getByRole('button', { name: 'More options' }).click();
    await typeAndCheck(page.getByPlaceholder('Add details...'), 'edit-expense-note');
});

test('the search in Transactions', async () => {
    await page.getByRole('link', { name: /Transactions/ }).click();
    await typeAndCheck(page.getByPlaceholder(/Search transactions/), 'search');
});

test('the note of money put in', async () => {
    await page.getByRole('button', { name: /Add Funds/ }).click();
    await page.getByRole('button', { name: 'More options' }).click();
    await typeAndCheck(page.getByPlaceholder('Add a note...'), 'add-funds-note');
});

test('the name of a new member', async () => {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Manage Members/ }).click();
    await page.getByRole('button', { name: /Add member/i }).click();
    await typeAndCheck(page.getByPlaceholder('e.g. Alice'), 'member-name');
});

test('the name of a new category', async () => {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Categories/ }).click();
    await page.getByRole('button', { name: /Add category/i }).click();
    await typeAndCheck(page.getByPlaceholder('e.g. Groceries'), 'category-name');
});

test('the name of a new pot', async () => {
    await page.getByRole('button', { name: /Current Pot/i }).click();
    await page.getByRole('button', { name: /Create New Pot/ }).click();
    await typeAndCheck(page.getByPlaceholder('e.g. Household Expenses'), 'pot-name');
});

test('one tap on a button is enough while the keyboard is open', async () => {
    await page.getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Manage Members/ }).click();
    await page.getByRole('button', { name: /Add member/i }).click();
    await typeInto(page.getByPlaceholder('e.g. Alice'));
    await tap(page.getByRole('dialog').getByRole('button', { name: 'Add Member' }));
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await query(page, `SELECT name FROM members WHERE name = 'Milk'`)).toHaveLength(1);
    await keyboardIsClosed();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await suggestMilk();
    await page.getByRole('link', { name: /Agent/ }).click();
    await typeInto(page.getByPlaceholder(/Paste notes/));
    const parse = page.getByRole('button', { name: /Parse/ });
    await parse.scrollIntoViewIfNeeded();
    await tap(parse);
    await expect(page.getByRole('button', { name: /Request Changes/ })).toBeVisible();
});
