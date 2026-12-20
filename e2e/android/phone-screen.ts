/**
 * Android's own screens, such as the file picker. They are outside the app's page, so Playwright's
 * locators cannot see them: read what is on the screen with Android's uiautomator and tap there.
 */
import { expect, type AndroidDevice } from '@playwright/test';

interface ScreenItem {
    text: string;
    description: string;
    id: string;
    enabled: boolean;
    x: number;
    y: number;
}

const DUMP = '/data/local/tmp/screen.xml';

async function readScreen(device: AndroidDevice): Promise<ScreenItem[]> {
    const xml = (await device.shell(`rm -f ${DUMP}; uiautomator dump ${DUMP} > /dev/null 2>&1; cat ${DUMP}`)).toString();
    return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
        const attribute = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '';
        const [left, top, right, bottom] = (attribute('bounds').match(/\d+/g) ?? []).map(Number);
        return {
            text: attribute('text'),
            description: attribute('content-desc'),
            id: attribute('resource-id'),
            enabled: attribute('enabled') === 'true',
            x: Math.round((left + right) / 2),
            y: Math.round((top + bottom) / 2),
        };
    });
}

/** Wait until something with this text or description is on the phone's screen and can be tapped. */
export async function waitOnPhone(device: AndroidDevice, label: string | RegExp, isRight: (item: ScreenItem) => boolean = () => true): Promise<ScreenItem> {
    const matches = (value: string) => (typeof label === 'string' ? value === label : label.test(value));
    let found: ScreenItem | undefined;
    await expect(async () => {
        const items = await readScreen(device);
        found = items.find((item) => (matches(item.text) || matches(item.description)) && isRight(item));
        const seen = items.flatMap(({ text, description }) => text || description || []).join(' | ');
        expect(found, `${label} is not on the phone's screen, which shows: ${seen}`).toBeDefined();
        expect(found!.enabled, `${label} can be tapped`).toBe(true);
    }).toPass({ timeout: 30_000 });
    return found!;
}

export async function tapOnPhone(device: AndroidDevice, label: string | RegExp) {
    await touch(device, await waitOnPhone(device, label));
}

/** A finger that stays down for a moment: Android 11's file list ignores `input tap`, which has no length. */
async function touch(device: AndroidDevice, { x, y }: ScreenItem) {
    await device.shell(`input swipe ${x} ${y} ${x} ${y} 80`);
}

async function expectGone(device: AndroidDevice, isIt: (item: ScreenItem) => boolean) {
    await expect.poll(async () => {
        const items = await readScreen(device); // empty when Android could not read the screen
        return items.length > 0 && !items.some(isIt);
    }, { timeout: 5_000 }).toBe(true);
}

/** Press back until this is gone from the phone's screen. The first press can just leave a text field. */
export async function goBackFrom(device: AndroidDevice, label: RegExp) {
    await waitOnPhone(device, label);
    await expect(async () => {
        await device.shell('input keyevent KEYCODE_BACK');
        await expectGone(device, ({ text }) => label.test(text));
    }).toPass({ timeout: 30_000 });
}

/**
 * Tap a place or a file in a list of Android's file screens, which opens it. The title above the
 * list can have the same text. A tap while the screen still moves can be lost: then tap again.
 */
export async function openInFileList(device: AndroidDevice, name: string | RegExp) {
    const isInList = ({ id }: ScreenItem) => id === 'android:id/title';
    await expect(async () => {
        const item = await waitOnPhone(device, name, isInList);
        await touch(device, item);
        await expectGone(device, (other) => other.text === item.text && isInList(other));
    }).toPass({ timeout: 60_000 });
}
