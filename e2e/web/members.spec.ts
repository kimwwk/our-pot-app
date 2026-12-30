/**
 * The members on Home, and Manage Members in Settings, on a yen pot kept by
 * three people over three months, at the narrowest common phone width.
 *
 * The numbers on screen are the ones worked out by hand below; the data code
 * behind them is tested case by case in lib/data/__tests__/member-balances.test.ts.
 * Screenshots are attached to the report.
 */
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mockAiApi, text, toolCalls } from './ai-mock';
import { execute, openApp, query } from './app';

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

type Who = 'Mina' | 'Ken' | 'Jo' | 'Pot';
type Status = 'completed' | 'pending_reimbursement' | 'reimbursed';

/** Amounts in yen. Mina, Ken and Jo joined in that order. */
const ENTRIES: [string, Who, 'DEPOSIT' | 'EXPENSE', number, string, string?, Status?][] = [
    ['2026-10-01', 'Mina', 'DEPOSIT', 40_000, 'October top-up'],
    ['2026-10-01', 'Ken', 'DEPOSIT', 30_000, 'October top-up'],
    ['2026-10-02', 'Jo', 'DEPOSIT', 30_000, 'October top-up'],
    ['2026-10-04', 'Pot', 'EXPENSE', 18_420, 'Supermarket', 'Groceries'],
    ['2026-10-11', 'Pot', 'EXPENSE', 12_600, 'Izakaya dinner', 'Dining Out'],
    ['2026-10-15', 'Pot', 'EXPENSE', 9_214, 'Gas bill', 'Utilities'],
    ['2026-10-18', 'Mina', 'EXPENSE', 8_400, 'Pharmacy', 'Groceries', 'pending_reimbursement'],
    ['2026-10-25', 'Pot', 'EXPENSE', 5_170, 'Internet', 'Utilities'],
    ['2026-11-01', 'Mina', 'DEPOSIT', 40_000, 'November top-up'],
    ['2026-11-01', 'Ken', 'DEPOSIT', 30_000, 'November top-up'],
    ['2026-11-03', 'Jo', 'DEPOSIT', 30_000, 'November top-up'],
    ['2026-11-06', 'Pot', 'EXPENSE', 21_305, 'Supermarket', 'Groceries'],
    ['2026-11-09', 'Ken', 'EXPENSE', 5_500, 'Taxi home', 'Transport', 'reimbursed'],
    ['2026-11-14', 'Pot', 'EXPENSE', 3_298, 'Kitchen roll and soap', 'Groceries'],
    ['2026-11-20', 'Ken', 'EXPENSE', 23_600, 'Electricity bill', 'Utilities', 'pending_reimbursement'],
    ['2026-11-22', 'Pot', 'EXPENSE', 24_150, 'Yakiniku night', 'Dining Out'],
    ['2026-11-28', 'Pot', 'EXPENSE', 8_760, 'Train passes', 'Transport'],
    ['2026-12-01', 'Mina', 'DEPOSIT', 40_000, 'December top-up'],
    ['2026-12-01', 'Ken', 'DEPOSIT', 30_000, 'December top-up'],
    ['2026-12-03', 'Pot', 'EXPENSE', 19_880, 'Supermarket', 'Groceries'],
    ['2026-12-05', 'Jo', 'EXPENSE', 4_000, 'Bakery', 'Groceries', 'pending_reimbursement'],
    ['2026-12-07', 'Pot', 'EXPENSE', 16_432, 'Supermarket', 'Groceries'],
    ['2026-12-09', 'Pot', 'EXPENSE', 11_980, 'Water bill', 'Utilities'],
    ['2026-12-11', 'Pot', 'EXPENSE', 4_290, 'Coffee beans', 'Groceries'],
    ['2026-12-12', 'Pot', 'EXPENSE', 7_615, 'Ramen', 'Dining Out'],
    ['2026-12-13', 'Pot', 'EXPENSE', 22_548, 'Supermarket', 'Groceries'],
    ['2026-12-15', 'Pot', 'EXPENSE', 6_120, 'Bus cards', 'Transport'],
];

/**
 * Worked out by hand. Spent ¥233,282: split into ¥77,761, ¥77,761, ¥77,760 (the
 * 2 leftover yen go to Mina and Ken, who joined first). In the pot now ¥72,718:
 * top-ups ¥270,000, less ¥191,782 the pot paid and ¥5,500 it paid back to Ken.
 * The total on Home is ¥36,718: that, less the ¥36,000 the three paid themselves.
 * Jo topped up ¥60,000 and paid ¥4,000, so is ¥13,760 short of ¥77,760. Mina and
 * Ken put in more than their part. What Home shows for each, from top to bottom:
 */
const TOTAL = '¥36,718';
const ON_HOME = [
    'JoJoLow¥60,000Needs to top up ¥13,760After taking off ¥4,000 they paid',
    'MiMina¥120,000To be paid back ¥8,400',
    'KeKen¥90,000To be paid back ¥23,600',
];

async function fillPot(page: Page) {
    const [account] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const categories = Object.fromEntries((await query(page, 'SELECT id, name FROM categories')).map((row) => [row.name, row.id]));
    const ids: Record<Who, string> = { Pot: String(kitty.id), Mina: 'member-mina', Ken: 'member-ken', Jo: 'member-jo' };
    const pot = quote(String(account.id));

    const rows = ENTRIES.map(([date, who, type, amount, description, category, status], i) => {
        const stamp = `${date}T12:00:00.000Z`;
        return `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at)
            VALUES ('tx-${i}', ${pot}, ${quote(ids[who])}, ${category ? quote(String(categories[category])) : 'NULL'}, '${type}', ${amount * 100},
            ${quote(description)}, ${quote(description)}, '${date}', '${status ?? 'completed'}', '${stamp}', '${stamp}');`;
    });
    await execute(page, `
        UPDATE accounts SET name = 'Home pot', currency = 'JPY';
        INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at) VALUES
            ('member-mina', ${pot}, 'Mina', 'member', 0, '2026-09-20T09:00:00.000Z', '2026-09-20T09:00:00.000Z'),
            ('member-ken', ${pot}, 'Ken', 'member', 0, '2026-09-20T09:01:00.000Z', '2026-09-20T09:01:00.000Z'),
            ('member-jo', ${pot}, 'Jo', 'member', 0, '2026-09-20T09:02:00.000Z', '2026-09-20T09:02:00.000Z');
        ${rows.join('\n')}
    `);
    await page.reload();
    await openApp(page);
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.use({ viewport: { width: 360, height: 780 } });

/** Each person's row or card in the Members block on Home, from top to bottom. */
const peopleOnHome = (page: Page) => page.getByRole('main').locator('.gap-3').filter({ has: page.getByText(/^(Mina|Ken|Jo|Kenji)$/) });

const membersTitle = (page: Page) => page.getByRole('heading', { name: 'Members', level: 1, exact: true });

/** From the tab bar: Settings, then "Manage Members". */
async function openManageMembers(page: Page) {
    await page.getByRole('navigation').getByRole('link', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Manage Members/ }).click();
    await expect(membersTitle(page)).toBeVisible();
}

async function closeManageMembers(page: Page) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(membersTitle(page)).toBeHidden();
}

const openHome = (page: Page) => page.getByRole('navigation').getByRole('link', { name: /Home/ }).click();

test('people are added, renamed and removed in Manage Members, and Home follows', async ({ page }) => {
    await openApp(page);
    await page.getByRole('main').getByRole('button', { name: 'Add Members' }).click(); // Home of a new pot
    await expect(page).toHaveURL('/settings');
    await openManageMembers(page);

    const name = page.getByRole('dialog').getByRole('textbox');
    const save = page.getByRole('dialog').getByRole('button', { name: /^(Add|Save)/ });
    for (const person of ['Mina', 'Ken']) {
        await page.getByRole('button', { name: 'Add member', exact: true }).click();
        await name.fill(person);
        await save.click();
        await expect(page.getByRole('button', { name: `Edit ${person}` })).toBeVisible();
    }
    await closeManageMembers(page);
    await expect(page.getByRole('button', { name: /Manage Members/ })).toContainText('2 members');

    await openManageMembers(page);
    await page.getByRole('button', { name: 'Edit Ken' }).click();
    await name.fill('Kenji');
    await save.click();
    await page.getByRole('button', { name: 'Remove Mina' }).click();
    await expect(page.getByRole('button', { name: 'Remove Mina' })).toBeHidden();
    await closeManageMembers(page);
    await expect(page.getByRole('button', { name: /Manage Members/ })).toContainText('1 member');

    await openHome(page);
    await expect(peopleOnHome(page)).toHaveText(['KeKenjiCA$0.00']);
    await page.getByRole('button', { name: /Current Pot/ }).click();
    await expect(page.getByText('CA$0.00 · 1 member', { exact: true })).toBeVisible(); // without Mina, and without The Pot itself
});

test('Home shows what each person topped up, who needs to top up, and who is to be paid back', async ({ page }, testInfo) => {
    await openApp(page);
    await fillPot(page);

    const home = page.getByRole('main');
    await expect(home.getByRole('heading', { level: 1 })).toHaveText(TOTAL);
    await expect(home.getByText('Total Balance')).toBeVisible();
    await expect(home.getByText(`${TOTAL} remaining`)).toBeVisible();
    await expect(peopleOnHome(page)).toHaveText(ON_HOME);

    const last = peopleOnHome(page).last();
    await last.evaluate((row) => row.scrollIntoView({ block: 'center' })); // clear of the bottom bar
    await expect(last).toHaveCSS('opacity', '1'); // the rows fade in one by one
    await attachScreenshot(page, testInfo, 'home-360-members');
});

// 320px: a 360px phone with Android's larger display size.
for (const width of [320, 360]) {
    test(`the four tabs fit side by side at ${width}px, whichever is open`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 780 });
        await openApp(page);
        const names = ['Home', 'Transactions', 'Agent', 'Settings'];
        // Each tab's name, not its link: a long name can run out of its link.
        const labels = page.getByRole('navigation').getByRole('link').locator(':scope > span');
        await expect(labels).toHaveText(names);

        for (const [i, name] of names.entries()) {
            await labels.nth(i).click();
            await expect(labels.nth(i)).toHaveCSS('font-weight', '700'); // the open tab's name is bold, so wider
            let right = 0;
            for (const box of await labels.evaluateAll((all) => all.map((label) => label.getBoundingClientRect().toJSON()))) {
                expect(box.left, `gap before a name with ${name} open`).toBeGreaterThan(right);
                right = box.right;
            }
            expect(right, `end of the last name with ${name} open`).toBeLessThan(width);
            if (name === 'Home') await attachScreenshot(page, testInfo, `tabs-${width}`);
        }
    });
}

test('the members on Home fit at 320px with text at 130%', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await openApp(page);
    await fillPot(page);
    await execute(page, `UPDATE members SET name = 'Maximiliana-Alexandrina von Hohenberg' WHERE id = 'member-mina';
        UPDATE transactions SET amount = amount * 1000 WHERE member_id = 'member-mina';`);
    await page.reload();
    await openApp(page);
    const people = page.getByRole('main').locator('.gap-3').filter({ hasText: /To be paid back|Needs to top up/ });
    await expect(people).toHaveCount(3);

    const tooWide = await people.evaluateAll((rows) => rows.flatMap((row) => {
        // Android's larger text: every font grows, boxes do not.
        const all = [...row.querySelectorAll<HTMLElement>('p, span:not(:has(span))')];
        const sizes = all.map((element) => parseFloat(getComputedStyle(element).fontSize));
        all.forEach((element, i) => { element.style.fontSize = `${sizes[i] * 1.3}px`; });
        const box = row.getBoundingClientRect();
        return all.filter((element) => {
            if (getComputedStyle(element).textOverflow === 'ellipsis') return false; // a long name gives way
            const range = document.createRange();
            range.selectNodeContents(element);
            const text = range.getBoundingClientRect();
            return text.right > box.right + 0.5 || text.left < box.left - 0.5;
        }).map((element) => element.textContent);
    }));
    expect(tooWide).toEqual([]);
    await people.last().evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await attachScreenshot(page, testInfo, 'home-320-large-text');
});

test('tapping a person in Manage Members shows their last entries, and paying them back updates Home', async ({ page }) => {
    await openApp(page);
    await fillPot(page);
    await openManageMembers(page);

    await page.getByText('Ken', { exact: true }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Contributed').locator('..')).toContainText('¥90,000');
    await expect(sheet.getByText('To Reimburse').locator('..')).toContainText('¥23,600');
    await expect(sheet.getByText('Electricity bill')).toBeVisible();
    await expect(sheet.getByText('October top-up')).toHaveCount(1); // the oldest of Ken's five
    await expect(sheet.getByText('Supermarket')).toHaveCount(0);
    await page.getByRole('button', { name: 'Reimburse ¥23,600' }).click();
    await expect(page.getByRole('button', { name: /^Reimburse/ })).toBeHidden();
    await expect(sheet.getByText('To Reimburse').locator('..')).toContainText('¥0');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await closeManageMembers(page);

    await openHome(page);
    await expect(peopleOnHome(page)).toHaveText([ON_HOME[0], ON_HOME[1], 'KeKen¥90,000']);
    // Already taken off before, so the total stays the same.
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(TOTAL);
});

/** One word, wider than any place that shows it. */
const LONG_WORD = 'Wolfeschlegelsteinhausenbergerdorffmaximiliana';

/** Each place that draws the long name outside the screen or outside a box around it. */
function longNamesOutOfTheirBox(page: Page): Promise<string[]> {
    return page.evaluate((name) => {
        const problems: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const element = walker.currentNode.parentElement!;
            if (!walker.currentNode.textContent!.includes(name) || element.closest('.sr-only')) continue;
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            // Text that is cut off with an ellipsis ends where its box does.
            const cutOff = getComputedStyle(element).textOverflow === 'ellipsis' || getComputedStyle(element).webkitLineClamp !== 'none';
            const drawn = (cutOff ? element : range).getBoundingClientRect();
            for (let box: HTMLElement | null = element; box; box = box.parentElement) {
                const edge = box === document.body ? { left: 0, right: window.innerWidth } : box.getBoundingClientRect();
                if (drawn.left < edge.left - 0.5 || drawn.right > edge.right + 0.5) {
                    problems.push(`${Math.round(drawn.left)} to ${Math.round(drawn.right)} runs out of <${box.tagName.toLowerCase()} class="${box.className}">`);
                    break;
                }
            }
        }
        return problems;
    }, LONG_WORD);
}

test.describe('a name that is one long word', () => {
    test.beforeEach(async ({ page }) => {
        await openApp(page);
        await fillPot(page);
        await execute(page, `UPDATE members SET name = '${LONG_WORD}' WHERE id = 'member-ken'`);
        await page.reload();
        await openApp(page);
    });

    /** `beside`: what shares a row with the name and has to stay on screen. */
    async function expectNameFits(page: Page, testInfo: TestInfo, screen: string, beside: Locator[] = []) {
        for (const item of beside) await expect.soft(item, `beside the name on ${screen}`).toBeInViewport({ ratio: 1 });
        await expect.soft.poll(() => longNamesOutOfTheirBox(page), { message: screen, timeout: 3_000 }).toEqual([]);
        await attachScreenshot(page, testInfo, `long-name-${screen.replace(/\W+/g, '-')}`);
    }

    test('leaves the date of an entry on one line', async ({ page }, testInfo) => {
        await page.getByRole('navigation').getByRole('link', { name: /Transactions/ }).click();
        await page.getByRole('button', { name: /Nov/ }).first().click();
        const dates = page.getByText(/^Nov \d+$/);
        await expect(dates.first()).toBeVisible();
        const heights = await dates.evaluateAll((all) => all.map((date) => date.getBoundingClientRect().height));
        expect(new Set(heights).size, `heights of the dates: ${heights}`).toBe(1); // The Pot's and Ken's
        await expectNameFits(page, testInfo, 'transactions');
    });

    test('stays in its box in Manage Members, in the sheets and where a payer is chosen', async ({ page }, testInfo) => {
        await openManageMembers(page);
        const edit = page.getByRole('button', { name: `Edit ${LONG_WORD}` });
        await expectNameFits(page, testInfo, 'manage members', [edit, page.getByRole('button', { name: `Remove ${LONG_WORD}` })]);

        await page.getByText(LONG_WORD, { exact: true }).click();
        await expect(page.getByRole('dialog').getByText('Electricity bill')).toBeInViewport();
        await expectNameFits(page, testInfo, 'member sheet');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
        await edit.click();
        await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue(LONG_WORD);
        await expectNameFits(page, testInfo, 'edit member');

        await openApp(page);
        await page.getByRole('button', { name: /Add Funds/ }).click();
        const contributor = page.getByRole('button', { name: /^Contributor/ });
        const person = page.getByRole('button', { name: new RegExp(`^${LONG_WORD}`) });
        await contributor.click();
        await person.click();
        await expect(person).toBeHidden();
        await contributor.click();
        await expectNameFits(page, testInfo, 'add funds', [person.locator('.lucide-check')]);
        // Two long names can start the same: here the whole name is there to read, on as many lines as it needs.
        const hidden = await person.getByText(LONG_WORD, { exact: true }).evaluate((name) => name.scrollHeight - name.clientHeight);
        expect(hidden, 'height of the name that is cut off').toBe(0);
    });

    test('stays in its box on the card of an AI proposal', async ({ page }, testInfo) => {
        const [groceries] = await query(page, `SELECT id FROM categories WHERE name = 'Groceries'`);
        await mockAiApi(page, [
            toolCalls({
                toolName: 'createTransactionChangeRequest',
                input: { type: 'EXPENSE', amount: 1200, merchant: 'Bakery', description: `Bread for ${LONG_WORD}`, categoryId: groceries.id, memberId: 'member-ken' },
            }),
            toolCalls({ toolName: 'confirmChangeSet', input: { title: `Bread for ${LONG_WORD}`, description: `${LONG_WORD} paid for bread` } }),
            text('Proposed.'),
        ]);
        await page.getByRole('navigation').getByRole('link', { name: /Agent/ }).click();
        await page.getByPlaceholder(/Paste notes/).fill('bread');
        await page.getByRole('button', { name: /Parse/ }).click();
        await expect(page.getByRole('button', { name: /Approve/ })).toBeVisible();
        await expectNameFits(page, testInfo, 'ai proposal');
    });
});
