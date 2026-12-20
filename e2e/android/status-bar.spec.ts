/** Temporary: which demo mode commands show a clean status bar. */
import fs from 'fs';
import { test } from '@playwright/test';
import { connectDevice } from './app';

test('status bar', async () => {
    const device = await connectDevice();
    const demo = (c: string) => device.shell(`am broadcast -a com.android.systemui.demo -e command ${c}`);
    const pause = () => new Promise((r) => setTimeout(r, 2_500));
    const wifi = 'network -e wifi show -e level 4 -e fully true';
    const mobile = 'network -e mobile show -e level 4 -e datatype none -e fully true';
    const both = 'network -e wifi show -e mobile show -e level 4 -e datatype none -e fully true';
    const variants: Record<string, [string[], string[]]> = {
        a: [[], [wifi]], b: [[], [mobile]], c: [[], [both]], d: [[], ['network -e sims 1 -e nosim hide', both]],
        e: [['svc wifi disable'], [wifi]], f: [['svc wifi disable'], [both]], g: [['svc wifi disable'], [mobile]],
        h: [['svc wifi disable', 'svc data disable'], [both]], i: [['svc wifi enable', 'svc data disable'], [both]], j: [['svc wifi enable', 'svc data disable'], [wifi]],
    };
    await device.shell('wm size 1080x1920');
    await device.shell('wm density 432');
    await pause();
    await device.shell('settings put global sysui_demo_allowed 1');
    for (const [name, [before, commands]] of Object.entries(variants)) {
        await demo('exit');
        for (const command of before) await device.shell(command);
        await pause();
        for (const command of ['enter', 'clock -e hhmm 0930', 'battery -e level 100 -e plugged false', ...commands, 'notifications -e visible false']) await demo(command);
        await pause();
        fs.writeFileSync(test.info().outputPath(`bar-${name}.png`), await device.screenshot());
    }
    await demo('exit');
    for (const command of ['svc wifi enable', 'svc data enable', 'wm density reset', 'wm size reset']) await device.shell(command);
    await device.close();
});
