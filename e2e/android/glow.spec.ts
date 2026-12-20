/** Temporary: why the glow on Home is sometimes a hard disc. */
import fs from 'fs';
import { test, expect } from '@playwright/test';
import { connectDevice, install, uninstall, launch, stop, requiredEnv } from './app';
import { balanceHeading } from '../ui';
import { fillPot } from './play-pictures/pot';
import { putPhoneBack, setUpScreen } from './play-pictures/phone';

test('glow', async () => {
    const device = await connectDevice();
    await uninstall(device);
    await install(device, requiredEnv('CANDIDATE_APK'));
    let page = await launch(device);
    await fillPot(page);
    const shot = async (name: string) => {
        const state = () => page.evaluate(() => ({
            filters: [...document.querySelectorAll('[class*="blur-["]')].map((e) => getComputedStyle(e).filter),
            tags: [...document.querySelectorAll('style')].filter((e) => e.textContent!.includes('blur(80px)')).length,
            visible: document.visibilityState, url: location.href, at: Math.round(performance.now()),
        }));
        const before = await state();
        fs.writeFileSync(test.info().outputPath(`${name}.png`), await device.screenshot());
        console.log(name, JSON.stringify(before), JSON.stringify(await state()));
    };
    for (let i = 1; i <= 6; i++) {
        await stop(device);
        await setUpScreen(device, 336);
        page = await launch(device);
        await expect(balanceHeading(page)).toBeVisible();
        await page.addStyleTag({ content: [40, 80].map((size) => `.blur-\\[${size}px\\] { filter: blur(${size}px) }`).join('\n') });
        await page.waitForTimeout(1_000);
        await shot(`${i}a-1s`);
        await page.waitForTimeout(3_000);
        await shot(`${i}b-4s`);
        await page.evaluate(() => window.scrollTo(0, 60));
        await page.waitForTimeout(300);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(1_000);
        await shot(`${i}c-scrolled`);
    }
    await putPhoneBack(device);
    await device.close();
});
