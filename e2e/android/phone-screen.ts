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
    await tap(device, await waitOnPhone(device, label));
}

export async function tap(device: AndroidDevice, { x, y }: ScreenItem) {
    await device.shell(`input tap ${x} ${y}`);
}

/** Android can lose a tap while its screen still moves. Do it again, but only while the item is still there. */
async function untilGone(device: AndroidDevice, isIt: (item: ScreenItem) => boolean, act: (item: ScreenItem) => Promise<unknown>) {
    await expect(async () => {
        const items = await readScreen(device);
        expect(items.length, 'the phone\'s screen could be read').toBeGreaterThan(0);
        const item = items.find(isIt);
        if (item) await act(item);
        expect(item?.text, 'still on the phone\'s screen').toBeUndefined();
    }).toPass({ timeout: 60_000, intervals: [1_000] });
}

/** Press back until this is gone from the phone's screen. The first press can just leave a text field. */
export async function goBackFrom(device: AndroidDevice, label: RegExp) {
    await waitOnPhone(device, label);
    await untilGone(device, ({ text }) => label.test(text), () => device.shell('input keyevent KEYCODE_BACK'));
}

/** Open a place or a file in a list of Android's file screens. The title above the list can have the same text. */
export async function openInFileList(device: AndroidDevice, name: string | RegExp) {
    const isInList = ({ id }: ScreenItem) => id === 'android:id/title';
    const { text } = await waitOnPhone(device, name, isInList);
    await untilGone(device, (item) => item.text === text && isInList(item), (item) => tap(device, item));
}

const FILLER = '/data/local/tmp/full';

/** Fill the phone's storage, except for this many KB. Reading the phone's screen does not work until emptyPhone(). */
export async function fillPhone(device: AndroidDevice, spareKb: number) {
    const fill = 'i=0; for size in 1G 100M 10M 1M 64K 4K; do while fallocate -l $size FILLER-$i; do i=$((i+1)); done; done'.replace('FILLER', FILLER);
    await emptyPhone(device);
    await device.shell(`fallocate -l ${spareKb}K ${FILLER}-spare; (${fill}) 2> /dev/null; rm ${FILLER}-spare`);
}

export async function emptyPhone(device: AndroidDevice) {
    await device.shell(`rm -f ${FILLER}-*`);
}
