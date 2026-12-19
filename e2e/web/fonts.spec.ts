/** The fonts are part of the app: nothing is asked from Google, and icons show without internet. */
import { test, expect } from '@playwright/test';
import { openApp } from './app';

test('text and icons use the bundled fonts, with no request to another server', async ({ page, baseURL }) => {
    const elsewhere: string[] = [];
    await page.route((url) => url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin, (route) => {
        elsewhere.push(route.request().url());
        return route.abort();
    });
    await openApp(page);

    // As its name in letters, the icon would be several times as wide as it is high.
    const icon = page.getByRole('link', { name: /Settings/ }).locator('.material-symbols-outlined');
    await expect.poll(async () => (await icon.boundingBox())?.width).toBe(24);

    const loaded = await page.evaluate(() => [...document.fonts]
        .filter((font) => font.status === 'loaded')
        .map((font) => `${font.family} ${font.unicodeRange}`));
    expect(loaded).toContainEqual(expect.stringContaining('materialSymbols'));
    // With its range, so characters the font had no say in before stay as they were (app/fonts/README.md).
    expect(loaded).toContainEqual(expect.stringMatching(/plusJakarta.* U\+2191/));
    expect(elsewhere).toEqual([]);
});
