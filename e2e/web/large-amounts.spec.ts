/**
 * Large amounts stay on one line and inside their box at phone widths.
 *
 * A pot kept in yen reaches tens of millions. Every screen that shows money is
 * opened with such amounts at the narrowest common phone width (360px) and a
 * common one (412px). Each long number on it must sit on one line, inside the
 * screen and inside every box around it. A screenshot of each screen is
 * attached to the report.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { execute, openApp, query } from './app';
import { mockAiApi, toolCalls, text } from './ai-mock';

/** Amounts are stored in hundredths of the currency's main unit. */
const units = (amount: number) => amount * 100;

interface Pot {
    name: string;
    currency: string;
    /** The balance as the hero shows it, digits and separators only. */
    balance: string;
    transactions: { member: 'Haruto' | 'Yui' | 'Kitty'; type: 'DEPOSIT' | 'EXPENSE'; amount: number; description: string; category?: string; owed?: boolean }[];
}

const POTS: Pot[] = [
    {
        name: 'a yen pot holding 98,765,432',
        currency: 'JPY',
        balance: '98,765,432',
        transactions: [
            { member: 'Haruto', type: 'DEPOSIT', amount: 60_000_000, description: 'Savings transfer' },
            { member: 'Yui', type: 'DEPOSIT', amount: 40_000_000, description: 'Bonus' },
            { member: 'Kitty', type: 'EXPENSE', amount: 1_234_568, description: 'Apartment deposit', category: 'Rent' },
        ],
    },
    {
        name: 'a yen pot 12,345,678 in the red',
        currency: 'JPY',
        balance: '12,345,678',
        transactions: [
            { member: 'Haruto', type: 'DEPOSIT', amount: 10_000_000, description: 'Savings transfer' },
            { member: 'Yui', type: 'EXPENSE', amount: 12_345_678, description: 'New car', category: 'Transport', owed: true },
            { member: 'Kitty', type: 'EXPENSE', amount: 10_000_000, description: 'Renovation', category: 'Utilities' },
        ],
    },
    {
        name: 'a euro pot 12,345,678.90 in the red',
        currency: 'EUR',
        balance: '12,345,678',
        transactions: [
            { member: 'Haruto', type: 'DEPOSIT', amount: 87_654_321.1, description: 'Savings transfer' },
            { member: 'Yui', type: 'EXPENSE', amount: 99_999_999.99, description: 'House', category: 'Rent', owed: true },
            { member: 'Kitty', type: 'EXPENSE', amount: 1e-2, description: 'Stamp', category: 'Utilities' },
        ],
    },
    {
        name: 'a Canadian dollar pot 12,345,678.90 in the red',
        currency: 'CAD',
        balance: '12,345,678',
        transactions: [
            { member: 'Haruto', type: 'DEPOSIT', amount: 87_654_321.1, description: 'Savings transfer' },
            { member: 'Yui', type: 'EXPENSE', amount: 99_999_999.99, description: 'House', category: 'Rent', owed: true },
            { member: 'Kitty', type: 'EXPENSE', amount: 1e-2, description: 'Stamp', category: 'Utilities' },
        ],
    },
];

const WIDTHS = [360, 412];

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** Put the pot's transactions into the app's only pot and start the app again on it. */
async function fillPot(page: Page, pot: Pot) {
    const [account] = await query(page, 'SELECT id FROM accounts');
    const [kitty] = await query(page, 'SELECT id FROM members WHERE is_kitty = 1');
    const categories = Object.fromEntries((await query(page, 'SELECT id, name FROM categories')).map((row) => [row.name, row.id]));
    const members: Record<string, unknown> = { Kitty: kitty.id, Haruto: 'member-haruto', Yui: 'member-yui' };
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const stamp = now.toISOString();

    const rows = pot.transactions.map((t, i) => {
        const amount = Math.round(units(t.amount));
        const category = t.category ? quote(String(categories[t.category])) : 'NULL';
        return `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, date, status, created_at, updated_at)
            VALUES ('tx-${i}', ${quote(String(account.id))}, ${quote(String(members[t.member]))}, ${category}, '${t.type}', ${amount},
            ${quote(t.description)}, ${quote(t.description)}, '${today}', '${t.owed ? 'pending_reimbursement' : 'completed'}', '${stamp}', '${stamp}');`;
    });
    await execute(page, `
        UPDATE accounts SET currency = '${pot.currency}';
        INSERT INTO members (id, account_id, name, role, is_kitty, created_at, updated_at) VALUES
            ('member-haruto', ${quote(String(account.id))}, 'Haruto Takahashi', 'member', 0, '${stamp}', '${stamp}'),
            ('member-yui', ${quote(String(account.id))}, 'Yui', 'member', 0, '${stamp}', '${stamp}');
        ${rows.join('\n')}
    `);
    await page.reload();
    await openApp(page);
}

/**
 * Every long number on screen that wraps, leaves the screen, or runs out of a
 * box around it (a card, a row, a cell, or anything that clips), and where
 * each one is (to tell when the screen has stopped moving).
 */
function checkAmounts(page: Page): Promise<{ problems: string[]; layout: string }> {
    return page.evaluate(() => {
        const longNumber = /\d{1,3}(?:,\d{3}){2,}|\d{7,}/;
        const problems: string[] = [];
        const layout: number[][] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode as Text;
            const element = node.parentElement;
            if (!element || !longNumber.test(node.data)) continue;
            if (element.closest('.sr-only')) continue; // for screen readers, not on screen
            // The text an amount is part of, e.g. "-¥12,345,678" split over spans.
            const amount = (element.closest('h1, p, span, div, button')?.textContent ?? node.data).trim().slice(0, 60);
            const range = document.createRange();
            range.selectNodeContents(node);
            const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
            if (lines.length === 0) continue; // not rendered
            if (new Set(lines.map((rect) => Math.round(rect.bottom))).size > 1) problems.push(`"${amount}" wraps onto ${lines.length} lines`);
            const box = range.getBoundingClientRect();
            layout.push([box.left, box.top, box.width, box.height].map(Math.round));
            if (box.left < -0.5 || box.right > window.innerWidth + 0.5) problems.push(`"${amount}" runs off the screen`);
            for (let outer = element; outer && outer !== document.body; outer = outer.parentElement!) {
                const style = getComputedStyle(outer);
                if (style.display.startsWith('inline') && style.overflowX === 'visible') continue;
                const edge = outer.getBoundingClientRect();
                if (box.left < edge.left - 0.5 || box.right > edge.right + 0.5) {
                    problems.push(`"${amount}" runs out of <${outer.tagName.toLowerCase()} class="${outer.className}">`);
                    break;
                }
                // A popup's box is the last that counts: it may hang outside the boxes around it.
                if (style.position === 'absolute' || style.position === 'fixed') break;
            }
        }
        return { problems, layout: JSON.stringify(layout) };
    });
}

async function expectAmountsFit(page: Page, testInfo: TestInfo, screen: string) {
    // Sheets slide in and lists animate: check once nothing has moved for a moment.
    let last = '';
    await expect.poll(async () => {
        const { layout } = await checkAmounts(page);
        const settled = layout === last;
        last = layout;
        return settled;
    }, { message: `${screen} never stopped moving`, intervals: [300], timeout: 10_000 }).toBe(true);
    expect((await checkAmounts(page)).problems, `amounts on ${screen}`).toEqual([]);
    const path = testInfo.outputPath(`${screen.replace(/\W+/g, '-')}.png`);
    await page.screenshot({ path });
    await testInfo.attach(screen, { path, contentType: 'image/png' });
}

test.describe('the balance on Home at 360px', () => {
    test.use({ viewport: { width: 360, height: 800 } });

    test('is as large as its box allows, with the cents counted at half the size they are drawn', async ({ page }, testInfo) => {
        await openApp(page);
        const balance = page.getByRole('main').getByRole('heading', { level: 1 });
        for (const { currency, cents, shown, fontSize } of [
            { currency: 'CAD', cents: 40_000, shown: 'CA$400.00', fontSize: 59.4 }, // the widest for its length
            { currency: 'GBP', cents: 120_000, shown: '£1,200.00', fontSize: 59.4 },
            { currency: 'CAD', cents: -1_234_567_890, shown: '-CA$12,345,678.90', fontSize: 28.8 },
            { currency: 'JPY', cents: 9_876_543_200, shown: '¥98,765,432', fontSize: 40.5 }, // no cents
            { currency: 'USD', cents: 120_000, shown: 'US$1,200.00', fontSize: 46.9 },
        ]) {
            await execute(page, `UPDATE accounts SET currency = '${currency}', balance = ${cents}`);
            await page.reload();
            await expect(balance).toHaveText(shown);
            await page.evaluate(() => document.fonts.ready.then(() => undefined));
            const drawn = await balance.evaluate((heading) => {
                const text = heading.querySelector('span > span')!;
                const range = document.createRange();
                range.selectNodeContents(text);
                return {
                    fontSize: parseFloat(getComputedStyle(text).fontSize),
                    room: heading.getBoundingClientRect().width - range.getBoundingClientRect().width,
                };
            });
            expect(drawn.fontSize, shown).toBeCloseTo(fontSize, 1);
            expect(drawn.room, `room left next to ${shown}`).toBeGreaterThanOrEqual(0);
        }
        await expectAmountsFit(page, testInfo, 'home, US$1,200.00');
    });
});

for (const width of WIDTHS) {
    test.describe(`at ${width}px`, () => {
        test.use({ viewport: { width, height: 800 } });

        for (const pot of POTS) {
            test(`${pot.name}: home, pot switcher, members and transactions`, async ({ page }, testInfo) => {
                await openApp(page);
                await fillPot(page, pot);

                await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toContainText(pot.balance);
                await expectAmountsFit(page, testInfo, 'home');
                await page.getByRole('main').getByText('Recent').scrollIntoViewIfNeeded();
                await expectAmountsFit(page, testInfo, 'home, scrolled');

                await page.getByRole('button', { name: /Current Pot/ }).click();
                await expectAmountsFit(page, testInfo, 'pot switcher');

                await page.goto('/settings');
                await page.getByRole('button', { name: /Manage Members/ }).click();
                await page.getByText('Haruto Takahashi', { exact: true }).click();
                await expect(page.getByRole('dialog').getByText('Recent Activity')).toBeInViewport();
                await expectAmountsFit(page, testInfo, 'member detail');
                await page.keyboard.press('Escape');
                if (pot.transactions.some((t) => t.member === 'Yui' && t.owed)) {
                    // Yui paid for something herself: the pot owes her, and the sheet shows the reimbursement.
                    await expect(page.getByRole('dialog')).toBeHidden();
                    await page.getByText('Yui', { exact: true }).click();
                    await expect(page.getByRole('button', { name: /^Reimburse / })).toBeInViewport();
                    await expectAmountsFit(page, testInfo, 'member detail, reimbursement pending');
                    await page.keyboard.press('Escape');
                }

                await page.goto('/transactions');
                await expect(page.getByText('Savings transfer')).toBeVisible();
                await expectAmountsFit(page, testInfo, 'transactions');
            });
        }

        test('typing a large expense and a large contribution', async ({ page }, testInfo) => {
            await openApp(page);
            await fillPot(page, POTS[0]);

            await page.getByRole('button', { name: /Expense/ }).click();
            for (const key of '98765432') await page.getByRole('button', { name: key, exact: true }).click();
            await expectAmountsFit(page, testInfo, 'add expense, typing');
            await page.getByRole('button', { name: 'Done' }).click();
            await expectAmountsFit(page, testInfo, 'add expense');

            await openApp(page);
            await page.getByRole('button', { name: /Add Funds/ }).click();
            await page.getByRole('dialog').getByRole('button', { name: /^\D*0(\.00)?$/ }).click(); // the amount, still 0
            for (const key of '98765432') await page.getByRole('button', { name: key, exact: true }).click();
            await page.getByRole('button', { name: 'Done' }).click();
            await expectAmountsFit(page, testInfo, 'add contribution');
        });

        test('reviewing an AI proposal with large amounts', async ({ page }, testInfo) => {
            await openApp(page);
            await fillPot(page, POTS[0]);
            const [rent] = await query(page, `SELECT id FROM categories WHERE name = 'Rent'`);
            const expense = (amount: number, merchant: string) => ({
                toolName: 'createTransactionChangeRequest',
                input: { type: 'EXPENSE', amount, merchant, description: merchant, categoryId: rent.id },
            });
            await mockAiApi(page, [
                toolCalls(expense(98_765_432, 'New house'), expense(12_345_678, 'Renovation')),
                toolCalls({ toolName: 'confirmChangeSet', input: { title: 'House and renovation' } }),
                text('Proposed both.'),
            ]);

            await page.getByRole('link', { name: /Agent/ }).click();
            await page.getByPlaceholder(/Paste notes/).fill('new house and the renovation');
            await page.getByRole('button', { name: /Parse/ }).click();
            await expect(page.getByText('House and renovation')).toBeVisible();
            await expect(page.getByText('New house', { exact: true })).toBeVisible();
            await expectAmountsFit(page, testInfo, 'AI proposal review');
        });
    });
}
