/**
 * User actions in the app's screens, shared by the web and Android end-to-end tests.
 */
import { expect, type Page } from '@playwright/test';

/** Add an expense from the home screen, the way a person does it. */
export async function addExpense(page: Page, expense: { amount: string; merchant: string; category: string }) {
    await page.getByRole('button', { name: /Expense/ }).click();
    for (const key of expense.amount) {
        await page.getByRole('button', { name: key, exact: true }).click();
    }
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('textbox', { name: 'Where did you spend?' }).fill(expense.merchant);
    await page.getByRole('button', { name: /Category/ }).click();
    await page.getByRole('button', { name: new RegExp(expense.category) }).click();
    await expect(page.getByRole('button', { name: new RegExp(`Category.*${expense.category}`) })).toBeVisible();
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
}

/** The balance shown at the top of the home screen. */
export function balanceHeading(page: Page) {
    return page.getByRole('main').getByRole('heading', { level: 1 });
}
