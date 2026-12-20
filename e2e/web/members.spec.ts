/**
 * The Members page, opened from Home and from Settings, on a yen pot kept by
 * three people over three months, at the narrowest common phone width. Home says
 * the same about each person.
 *
 * The numbers on screen are the ones worked out by hand below; the data code
 * behind them is tested case by case in lib/data/__tests__/member-balances.test.ts.
 * Screenshots of the page are attached to the report.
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
 * Worked out by hand. Spent ¥233,282: split into ¥77,761, ¥77,761, ¥77,760 (the
 * 2 leftover yen go to Mina and Ken, who joined first). In the pot now ¥72,718:
 * top-ups ¥270,000, less ¥191,782 the pot paid and ¥5,500 it paid back to Ken.
 * Left in the pot ¥36,718: that, less the ¥36,000 the three paid themselves.
 */
const EXPECTED = {
    left: '¥36,718',
    Mina: 'Mina has ¥50,639 left: put in ¥128,400, used ¥77,761.',
    Ken: 'Ken has ¥35,839 left: put in ¥113,600, used ¥77,761.',
    Jo: 'Jo needs to put in ¥13,760: put in ¥64,000, used ¥77,760.',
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

const membersTitle = (page: Page) => page.getByRole('heading', { name: 'Members', level: 1, exact: true });

/** With the link above the people on Home. */
async function openMembersFromHome(page: Page) {
    await page.getByRole('link', { name: 'Members View Details' }).click();
    await expect(membersTitle(page)).toBeVisible();
}

test('Members opens from Home and from Settings, and both ways back return there', async ({ page }, testInfo) => {
    await openApp(page);
    await fillPot(page);

    const places = [
        { open: page.getByRole('link', { name: 'Members View Details' }), path: '/', name: 'home' },
        { open: page.getByRole('link', { name: /^Jo.*Needs to put in/ }), path: '/', name: 'home-person' },
        { open: page.getByRole('button', { name: /Members.*3 members/ }), path: '/settings', name: 'settings' },
    ];
    // Android's back button and back gesture go one step back in the history, like goBack().
    const waysBack = [() => page.getByRole('button', { name: 'Back' }).click(), () => page.goBack()];
    for (const { open, path, name } of places) {
        if (path === '/settings') await page.getByRole('link', { name: /Settings/ }).click();
        for (const goBack of waysBack) {
            await open.evaluate((row) => row.scrollIntoView({ block: 'center' })); // clear of the bottom bar
            await attachScreenshot(page, testInfo, `members-from-${name}`);
            await open.click();
            await expect(membersTitle(page)).toBeVisible();
            await goBack();
            await expect(open).toBeVisible();
            await expect(page).toHaveURL(path);
        }
    }
});

test('people are added, renamed and removed on the Members page', async ({ page }) => {
    await openApp(page);
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add Members' }).click(); // Home of a new pot
    await expect(membersTitle(page)).toBeVisible();
    await main.getByRole('button', { name: 'Add Members' }).click();

    const name = page.getByRole('dialog').getByRole('textbox');
    const save = page.getByRole('dialog').getByRole('button', { name: /^(Add|Save)/ });
    const sheetTitle = page.getByRole('heading', { name: 'Add or Edit Members' });
    const closeSheet = async () => {
        await page.getByRole('button', { name: 'Back' }).last().click();
        await expect(sheetTitle).toBeHidden();
    };

    for (const person of ['Mina', 'Ken']) {
        await page.getByRole('button', { name: 'Add member', exact: true }).click();
        await name.fill(person);
        await save.click();
        await expect(page.getByRole('button', { name: `Edit ${person}` })).toBeVisible();
    }
    await closeSheet();
    await expect(main.getByText('2 people, spending split equally')).toBeVisible();

    await main.getByRole('button', { name: 'Add or Edit' }).click();
    await page.getByRole('button', { name: 'Edit Ken' }).click();
    await name.fill('Kenji');
    await save.click();
    await page.getByRole('button', { name: 'Remove Mina' }).click();
    await expect(page.getByRole('button', { name: 'Remove Mina' })).toBeHidden();
    await closeSheet();
    await expect(main.getByText('1 person', { exact: true })).toBeVisible();
    await expect(main.getByText('Kenji', { exact: true })).toBeVisible();

    // Back goes to Home, not to the sheet.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(main.getByRole('link', { name: /Kenji/ })).toBeVisible();
    await expect(main.getByText('Mina')).toHaveCount(0);
});

test('the Members page shows what each person has left or needs to put in, and Home says the same', async ({ page }, testInfo) => {
    await openApp(page);
    await fillPot(page);

    await openMembersFromHome(page);
    await expect(page.getByText('3 people, spending split equally')).toBeVisible();

    const main = page.getByRole('main');
    await expect(main.getByText(EXPECTED.left, { exact: true })).toBeVisible();
    await expect(main.getByText('¥72,718 in the pot now − ¥36,000 people paid with their own money')).toBeVisible();
    for (const name of ['Mina', 'Ken', 'Jo'] as const) {
        await expect(main.getByRole('button', { name: EXPECTED[name], exact: true })).toBeVisible();
    }
    await expect(main.getByText('¥50,639 left')).toBeVisible();
    await expect(main.getByText('¥35,839 left')).toBeVisible();
    await expect(main.getByText('Needs to put in ¥13,760')).toBeVisible();
    await attachScreenshot(page, testInfo, 'members-360');

    await expect(main.getByText('Joined late')).toHaveCount(0);
    await main.getByRole('button', { name: 'How this is worked out' }).click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(main.getByText('Someone who joined late is still counted for the whole time, from the first entry on 1 Oct 2026.')).toBeVisible();
    await expect(main.getByText(/Not marked as paid back: Jo\s¥4,000, Ken\s¥23,600, Mina\s¥8,400\./)).toBeVisible();
    await expect(main.getByText(/some used a little more: Ken\s¥1, Mina\s¥1\./)).toBeVisible();
    await expect(main.getByText(/minus what people need to put in, adds up to ¥72,718\./)).toBeVisible();
    await attachScreenshot(page, testInfo, 'members-360-how-this-is-worked-out');

    await page.getByRole('link', { name: /Home/ }).click();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(EXPECTED.left);

    // Home says the same about each person, and who is to be paid back.
    const home = page.getByRole('main');
    await home.getByText('To be paid back ¥23,600, already counted').evaluate((row) => row.scrollIntoView({ block: 'center' })); // clear of the bottom bar
    await expect(home.getByText('To be paid back ¥8,400, already counted')).toBeVisible();
    await expect(home.getByText('To be paid back ¥4,000, already counted')).toBeVisible();
    await expect(home.getByText('Needs to put in')).toHaveText(['Needs to put in ¥13,760']);
    await expect(home.getByText('¥35,839 left')).toBeVisible();
    await expect(home.getByText('¥50,639 left')).toBeVisible();
    // The rows fade in one by one: wait for the last.
    await expect(home.locator('div[style*="opacity"]').filter({ hasText: 'To be paid back ¥23,600' }).last()).toHaveCSS('opacity', '1');
    await attachScreenshot(page, testInfo, 'home-360-to-be-paid-back');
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

test('the Members page fits at 320px with text at 130%', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await openApp(page);
    await fillPot(page);
    await execute(page, `UPDATE members SET name = 'Maximiliana-Alexandrina von Hohenberg' WHERE id = 'member-ken';
        UPDATE transactions SET amount = amount * 1000 WHERE member_id = 'member-ken';`);
    await page.reload();
    await openApp(page);
    await openMembersFromHome(page);
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'How this is worked out' }).click();

    const tooWide = await main.evaluate((root) => {
        // Android's larger text: every font grows, boxes do not.
        const all = [...root.querySelectorAll<HTMLElement>('h1, h2, p, b, dt, dd, button, span:not(:has(span))')];
        const sizes = all.map((element) => parseFloat(getComputedStyle(element).fontSize));
        all.forEach((element, i) => { element.style.fontSize = `${sizes[i] * 1.3}px`; });
        return all.filter((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const box = element.parentElement!.closest('button, section, main > div')!.getBoundingClientRect(); // the card around it
            const text = range.getBoundingClientRect();
            return text.right > box.right + 0.5 || text.left < box.left - 0.5;
        }).map((element) => element.textContent);
    });
    expect(tooWide).toEqual([]);
    const title = (await main.getByRole('heading', { name: 'Members' }).boundingBox())!;
    const edit = (await main.getByRole('button', { name: 'Add or Edit' }).boundingBox())!;
    expect(title.x + title.width <= edit.x || title.y + title.height <= edit.y, 'the title and Add or Edit do not touch').toBe(true);
    await attachScreenshot(page, testInfo, 'members-320-large-text');
});

test('tapping a person shows their entries, and paying them back updates the page', async ({ page }) => {
    await openApp(page);
    await fillPot(page);
    await openMembersFromHome(page);

    await page.getByRole('main').getByRole('button').filter({ hasText: 'Ken' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Electricity bill')).toBeVisible();
    await expect(sheet.getByText('October top-up')).toHaveCount(1); // the oldest of Ken's five
    await expect(sheet.getByText('Supermarket')).toHaveCount(0);
    await page.getByRole('button', { name: /^Reimburse ¥23,600/ }).click();
    await expect(page.getByRole('button', { name: /^Reimburse/ })).toBeHidden();
    await page.keyboard.press('Escape');

    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: 'Ken has ¥12,239 left: put in ¥90,000, used ¥77,761.', exact: true })).toBeVisible();
    // Already taken off before, so what is left in the pot stays the same.
    await expect(main.getByText(EXPECTED.left, { exact: true })).toBeVisible();
    await expect(main.getByText('¥49,118 in the pot now − ¥12,400 people paid with their own money')).toBeVisible();
});
