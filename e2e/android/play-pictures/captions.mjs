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
/** The caption's part: 20% of the picture. The rest shows the app. */
const BAND = 384;
const SCREEN = { width: 1008, height: HEIGHT - BAND };

/**
 * The captions of our-pot-docs, seo/listing-draft.md, each on two lines. `rows` is the part of the
 * screenshot to show, in pixels from the top: without the buttons for what is not there yet (the row
 * of modes of the AI, Voice on Home), and without half of the bar at the bottom.
 */
const PICTURES = [
    { name: '1-card', caption: ['Type what you spent,', 'then approve it'], rows: [54, 1616] },
    { name: '2-home', caption: ['What’s left in', 'your shared pot'], rows: [62, 1566] },
    { name: '3-members', caption: ['See what each', 'person has left'], rows: [55, 1591] },
    { name: '4-transactions', caption: ['Every expense,', 'month by month'], rows: [72, 1636] },
    { name: '5-pots', caption: ['One pot per household,', 'trip or couple'], rows: [62, 1566] },
    { name: '6-backup', caption: ['Back up to a', 'file you keep'], rows: [360, 1920] },
];

/** Not in the set while Dictate, next to the note, only says "coming soon". */
const NOT_USED = { name: 'not-used/note', caption: ['Write it the way', 'you would text it'], rows: [226, 1866] };

const FONT = fileURLToPath(new URL('../../../app/fonts/PlusJakartaSans.woff2', import.meta.url));
const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;

/** In the app's font, green and dark background (app/globals.css). */
function pictureHtml({ caption, rows: [top, bottom] }, screenshot) {
    const scale = SCREEN.height / (bottom - top);
    return `<!doctype html><style>
        @font-face { font-family: Jakarta; src: url(${dataUrl(FONT, 'font/woff2')}); font-weight: 400 800; }
        * { margin: 0; box-sizing: border-box; }
        body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #13ec5b; }
        h1 { height: ${BAND}px; display: flex; flex-direction: column; align-items: center; justify-content: center;
             font: 800 104px/1.12 Jakarta; letter-spacing: -0.03em; white-space: nowrap; color: #0c1610; }
        div { position: relative; margin: 0 auto; width: ${SCREEN.width}px; height: ${SCREEN.height}px; border-radius: 56px 56px 0 0; overflow: hidden; background: #0c1610; }
        img { position: absolute; width: ${1080 * scale}px; left: ${(SCREEN.width - 1080 * scale) / 2}px; top: ${-top * scale}px; }
    </style><h1>${caption.map((line) => `<span>${line}</span>`).join('')}</h1><div><img src="${dataUrl(screenshot, 'image/png')}"></div>`;
}

const sheetHtml = (files, height) => `<!doctype html><style>
    body { margin: 0; padding: 24px; display: inline-flex; gap: 24px; background: #fff; }
    img { height: ${height}px; border-radius: 12px; }
</style>${files.map((file) => `<img src="${dataUrl(file, 'image/png')}">`).join('')}`;

const [from, to] = process.argv.slice(2);
fs.mkdirSync(to, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
const files = [];
for (const picture of [...PICTURES, NOT_USED]) {
    await page.setContent(pictureHtml(picture, path.join(from, `${picture.name}.png`)));
    await page.evaluate(async (widest) => {
        await document.fonts.ready;
        const heading = document.querySelector('h1');
        const width = Math.max(...[...heading.children].map((line) => line.offsetWidth));
        if (width > widest) heading.style.fontSize = `${Math.floor(104 * widest / width)}px`;
    }, SCREEN.width);
    const file = path.join(to, `${picture.name}.png`);
    await page.screenshot({ path: file });
    if (picture !== NOT_USED) files.push(file);
}
await page.setContent(sheetHtml(files, 960));
await page.locator('body').screenshot({ path: path.join(to, 'all-6.png') });
await browser.close();
