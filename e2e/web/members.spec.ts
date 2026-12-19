/**
 * The Members tab, reached from the bottom bar, on a yen pot kept by three
 * people over three months, at the narrowest common phone width.
 *
 * The numbers on screen are the ones worked out by hand below; the data code
 * behind them is tested case by case in lib/data/__tests__/member-balances.test.ts.
 * Screenshots of the tab are attached to the report.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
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
 * Worked out by hand. Spent ¥233,282: shares ¥77,761, ¥77,761, ¥77,760 (the
 * 2 leftover yen go to Mina and Ken, who joined first). Cash ¥72,718: top-ups
 * ¥270,000, less ¥191,782 the pot paid and ¥5,500 it paid back to Ken. Home
 * shows ¥36,718: the cash less the ¥36,000 the three paid themselves.
 */
const EXPECTED = {
    cash: '¥72,718', spent: '¥233,282', share: '¥77,761', homeBalance: '36,718',
    Mina: { paidIn: '¥128,400', share: '¥77,761', balance: '+¥50,639', ownPocket: '¥8,400' },
    Ken: { paidIn: '¥113,600', share: '¥77,761', balance: '+¥35,839', ownPocket: '¥23,600' },
    Jo: { paidIn: '¥64,000', share: '¥77,760', balance: '-¥13,760', ownPocket: '¥4,000' },
};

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

test('the Members tab shows paid in, share and balance for each member, and who owes whom', async ({ page }, testInfo) => {
    await openApp(page);
    await fillPot(page);

    await page.getByRole('link', { name: /Members/ }).click();
    await expect(page.getByRole('heading', { name: 'Members', level: 1 })).toBeVisible();
    await expect(page.getByText('All entries since 1 Oct 2026')).toBeVisible();

    const main = page.getByRole('main');
    await expect(main.getByText(EXPECTED.cash, { exact: true }).first()).toBeVisible();
    await expect(main.getByText(EXPECTED.spent, { exact: true })).toBeVisible();

    for (const name of ['Mina', 'Ken', 'Jo'] as const) {
        const card = main.getByRole('button').filter({ hasText: name });
        const expected = EXPECTED[name];
        await expect(card).toContainText(`Paid in${expected.paidIn}`);
        await expect(card).toContainText(`Share${expected.share}`);
        await expect(card).toContainText(`Balance${expected.balance}`);
        await expect(card).toContainText(`Paid in includes ${expected.ownPocket} from their own pocket.`);
        await expect(card).not.toContainText('incl. own pocket');
        await expect(card).toContainText('Share 1/3');
    }
    await expect(main.getByRole('button').filter({ hasText: 'Mina' })).toContainText('+¥1 rounding');
    await expect(main.getByRole('button').filter({ hasText: 'Jo' })).toContainText('owes the pot');
    await attachScreenshot(page, testInfo, 'members-360');

    const summary = main.getByRole('heading', { name: 'Who owes whom' }).locator('..');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(summary).toContainText('Jo owes the pot¥13,760');
    await expect(summary).toContainText('The pot owes Mina¥50,639');
    await expect(summary).toContainText('The pot owes Ken¥35,839');
    await expect(summary).toContainText(`All balances together = ${EXPECTED.cash}, the cash in the pot.`);
    await expect(summary).toContainText('Everyone shares all spending equally, including from before they joined.');
    await expect(summary).toContainText(`Home shows ¥${EXPECTED.homeBalance}: the cash less ¥36,000 members paid themselves that is not marked as paid back.`);
    await expect(summary).not.toContainText('marked completed');
    await attachScreenshot(page, testInfo, 'members-360-who-owes-whom');

    // What the note says Home shows is what Home shows.
    await page.getByRole('link', { name: /Home/ }).click();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toContainText(EXPECTED.homeBalance);

    // Home marks only Jo, with what the Members tab says Jo owes, and says who is to be paid back.
    const home = page.getByRole('main');
    await home.getByText('To be paid back ¥23,600').evaluate((row) => row.scrollIntoView({ block: 'center' })); // clear of the bottom bar
    await expect(home.getByText('To be paid back ¥8,400')).toBeVisible();
    await expect(home.getByText('To be paid back ¥4,000 (already counted)')).toBeVisible();
    await expect(home.getByText('Needs to top up')).toHaveText([`Needs to top up ${EXPECTED.Jo.balance.replace('-', '')}`]);
    await expect(home.getByText(/\bowes\b/i)).toHaveCount(0);
    // The rows fade in one by one: wait for the last.
    await expect(home.locator('div[style*="opacity"]').filter({ hasText: 'To be paid back ¥23,600' }).last()).toHaveCSS('opacity', '1');
    await attachScreenshot(page, testInfo, 'home-360-to-be-paid-back');
});

// 320px: a 360px phone with Android's larger display size.
for (const width of [320, 360]) {
    test(`the five tabs fit side by side at ${width}px, whichever is open`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 780 });
        await openApp(page);
        const names = ['Home', 'Transactions', 'Members', 'Agent', 'Settings'];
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
            if (name === 'Members') await attachScreenshot(page, testInfo, `tabs-${width}`);
        }
    });
}

test('a member opens their own sheet from the Members tab, and paying them back updates the tab', async ({ page }) => {
    await openApp(page);
    await fillPot(page);
    await page.getByRole('link', { name: /Members/ }).click();

    await page.getByRole('main').getByRole('button').filter({ hasText: 'Ken' }).click();
    await page.getByRole('button', { name: /^Reimburse ¥23,600/ }).click();
    await expect(page.getByRole('button', { name: /^Reimburse/ })).toBeHidden();
    await page.keyboard.press('Escape');

    const ken = page.getByRole('main').getByRole('button').filter({ hasText: 'Ken' });
    await expect(ken).toContainText('Paid in¥90,000');
    await expect(ken).toContainText('Balance+¥12,239');
    await expect(page.getByRole('main').getByText('¥49,118', { exact: true }).first()).toBeVisible();
});
