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

/** Wait for an item with this text, description or id on the phone's screen, and tap it. */
export async function tapOnPhone(device: AndroidDevice, label: string | RegExp) {
    const matches = (value: string) => (typeof label === 'string' ? value === label : label.test(value));
    let item: ScreenItem | undefined;
    await expect(async () => {
        const items = await readScreen(device);
        item = items.find(({ text, description, id }) => matches(text) || matches(description) || matches(id));
        const seen = items.flatMap(({ text, description }) => text || description || []).join(' | ');
        expect(item, `${label} is not on the phone's screen, which shows: ${seen}`).toBeDefined();
        expect(item!.enabled, `${label} can be tapped`).toBe(true);
    }).toPass({ timeout: 30_000 });
    await device.shell(`input tap ${item!.x} ${item!.y}`);
}
