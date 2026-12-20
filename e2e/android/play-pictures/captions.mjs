/**
 * Puts the captions on the screenshots for Google Play, and makes one sheet with all of them.
 * Usage: node e2e/android/play-pictures/captions.mjs <folder with the screenshots> <folder for the pictures>
 *
 * Google Play's rules for the pictures (https://support.google.com/googleplay/android-developer/answer/9866151):
 * 9:16 and at least 1080 x 1920, PNG without transparency, the text on at most 20% of the picture.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const WIDTH = 1080;
const HEIGHT = 1920;
/** The caption's band: 20% of the picture. */
const BAND = 384;

/** The captions are the ones in our-pot-docs, seo/listing-draft.md. `from`: how many pixels of the screenshot to leave out at the top. */
const PICTURES = [
    { name: '1-card', caption: 'Type it. Check it. Approve it.', from: 0 },
    { name: '2-home', caption: 'What’s left in the pot, at a glance', from: 0 },
    { name: '3-members', caption: 'See what each person has left', from: 0 },
    { name: '4-note', caption: 'Write it the way you would text it', from: 0 },
    { name: '5-transactions', caption: 'Every expense, month by month', from: 0 },
    { name: '6-pots', caption: 'One pot per household, trip or couple', from: 0 },
    { name: '7-backup', caption: 'Back up to a file you keep', from: 0 },
];

const FONT = fileURLToPath(new URL('../../../app/fonts/PlusJakartaSans.woff2', import.meta.url));
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;

/** The app's font, green and dark background (app/globals.css). */
const pictureHtml = ({ caption, from }, screenshot) => `<!doctype html><style>
    @font-face { font-family: Jakarta; src: url(${dataUrl(FONT, 'font/woff2')}); font-weight: 400 800; }
    * { margin: 0; box-sizing: border-box; }
    body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #13ec5b; }
    h1 { height: ${BAND}px; padding: 0 64px; display: flex; align-items: center; justify-content: center; text-align: center; text-wrap: balance;
         font: 800 92px/1.1 Jakarta; letter-spacing: -0.03em; color: #0c1610; }
    div { margin: 0 36px; height: ${HEIGHT - BAND}px; border-radius: 56px 56px 0 0; overflow: hidden; background: #0c1610; }
    img { display: block; width: 100%; margin-top: -${from * (WIDTH - 72) / WIDTH}px; }
</style><h1>${caption}</h1><div><img src="${dataUrl(screenshot, 'image/png')}"></div>`;

const sheetHtml = (files, height) => `<!doctype html><style>
    body { margin: 0; padding: 24px; display: inline-flex; gap: 24px; background: #fff; }
    img { height: ${height}px; border-radius: 12px; }
</style>${files.map((file) => `<img src="${dataUrl(file, 'image/png')}">`).join('')}`;

const [from, to] = process.argv.slice(2);
fs.mkdirSync(to, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined });
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
const files = [];
for (const picture of PICTURES) {
    await page.setContent(pictureHtml(picture, path.join(from, `${picture.name}.png`)));
    await page.evaluate(() => document.fonts.ready);
    files.push(path.join(to, `${picture.name}.png`));
    await page.screenshot({ path: files.at(-1) });
}
await page.setContent(sheetHtml(files, 960));
await page.locator('body').screenshot({ path: path.join(to, 'all-7.png') });
await browser.close();
