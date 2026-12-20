/** Make the emulator look like a phone in a Google Play picture: a sharp screen and a clean status bar. */
import type { AndroidDevice } from '@playwright/test';

/** In pixels: the size of a Google Play picture, and the most this emulator can do. */
const SIZE = '1080x1920';

const DEMO = 'am broadcast -a com.android.systemui.demo -e command';

const pause = () => new Promise((resolve) => setTimeout(resolve, 3_000));

/**
 * Make the screen this many dp wide: the fewer, the larger everything on it. Phones have 360 to 430.
 * Call while the app is closed: Android makes every app's screen again when this changes.
 */
export async function setUpScreen(device: AndroidDevice, dp: number) {
    await device.shell(`wm size ${SIZE}`);
    await device.shell(`wm density ${Math.round(1080 / dp * 160)}`);
    await pause(); // the status bar starts again, without the demo mode
    // Android's demo mode: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/packages/SystemUI/docs/demo_mode.md
    await device.shell('settings put global sysui_demo_allowed 1');
    await device.shell(`${DEMO} exit`); // without this, not every icon shows
    await pause();
    for (const command of [
        'enter',
        'clock -e hhmm 0930',
        'battery -e level 100 -e plugged false',
        'network -e wifi show -e mobile show -e level 4 -e datatype none -e fully true',
        'notifications -e visible false',
    ]) await device.shell(`${DEMO} ${command}`);
    await pause();
}

/**
 * Set the clock to 9:30 on the latest 20th of a month, so that the pictures look the same whatever
 * day they are made: the pot has two weeks of entries in the month that the list shows.
 */
export async function setDate(device: AndroidDevice) {
    const now = new Date('2027-02-03T12:00:00Z');
    const month = now.getUTCMonth() - (now.getUTCDate() < 20 ? 1 : 0);
    await device.shell('settings put global auto_time 0'); // or Android corrects the clock
    await device.shell(`cmd alarm set-time ${Date.UTC(now.getUTCFullYear(), month, 20, 9, 30)}`);
}

export async function putPhoneBack(device: AndroidDevice) {
    await device.shell(`${DEMO} exit`);
    await device.shell('wm density reset');
    await device.shell('wm size reset');
    await device.shell(`cmd alarm set-time ${Date.now()}`);
    await device.shell('settings put global auto_time 1');
}
