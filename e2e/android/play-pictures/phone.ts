/** Make the emulator look like a phone in a Google Play picture: a sharp screen and a clean status bar. */
import type { AndroidDevice } from '@playwright/test';

/** Pixels and density: 360 x 800 dp, the narrowest common phone, so the text in the pictures is large. */
const SIZE = '1080x2400';
const DENSITY = '480';

const DEMO = 'am broadcast -a com.android.systemui.demo -e command';

/** Call before the app starts: Android closes its screen when the size changes. */
export async function setUpPhone(device: AndroidDevice) {
    await device.shell(`wm size ${SIZE}`);
    await device.shell(`wm density ${DENSITY}`);
    // Android's demo mode: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/packages/SystemUI/docs/demo_mode.md
    await device.shell('settings put global sysui_demo_allowed 1');
    for (const command of [
        'enter',
        'clock -e hhmm 0930',
        'battery -e level 100 -e plugged false',
        'network -e wifi show -e level 4 -e fully true',
        'network -e mobile show -e level 4 -e datatype none -e fully true',
        'notifications -e visible false',
    ]) await device.shell(`${DEMO} ${command}`);
}

export async function putPhoneBack(device: AndroidDevice) {
    await device.shell(`${DEMO} exit`);
    await device.shell('wm density reset');
    await device.shell('wm size reset');
}
