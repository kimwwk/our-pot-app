/**
 * A name that is one long word, and the check that it stays in its box.
 */
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

/** One word, wider than any place that shows it. */
export const LONG_WORD = 'Wolfeschlegelsteinhausenbergerdorffmaximiliana';

export async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** Each place that draws the long name outside the screen or outside a box around it. */
function longNamesOutOfTheirBox(page: Page): Promise<string[]> {
    return page.evaluate((name) => {
        const problems: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const element = walker.currentNode.parentElement!;
            if (!walker.currentNode.textContent!.includes(name) || element.closest('.sr-only')) continue;
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            // Text that is cut off with an ellipsis ends where its box does.
            const cutOff = getComputedStyle(element).textOverflow === 'ellipsis' || getComputedStyle(element).webkitLineClamp !== 'none';
            const drawn = (cutOff ? element : range).getBoundingClientRect();
            // A sheet lies over the page: around it is the screen, not the element it is written in.
            const around = (box: HTMLElement) => (getComputedStyle(box).position === 'fixed' ? document.body : box.parentElement);
            for (let box: HTMLElement | null = element; box; box = around(box)) {
                const edge = box === document.body ? { left: 0, right: window.innerWidth } : box.getBoundingClientRect();
                if (drawn.left < edge.left - 0.5 || drawn.right > edge.right + 0.5) {
                    problems.push(`${Math.round(drawn.left)} to ${Math.round(drawn.right)} runs out of <${box.tagName.toLowerCase()} class="${box.className}">`);
                    break;
                }
            }
        }
        return problems;
    }, LONG_WORD);
}

/** `beside`: what shares a row with the name and has to stay on screen. */
export async function expectNameFits(page: Page, testInfo: TestInfo, screen: string, beside: Locator[] = []) {
    for (const item of beside) await expect.soft(item, `beside the name on ${screen}`).toBeInViewport({ ratio: 1 });
    await expect.soft.poll(() => longNamesOutOfTheirBox(page), { message: screen, timeout: 3_000 }).toEqual([]);
    await attachScreenshot(page, testInfo, `long-name-${screen.replace(/\W+/g, '-')}`);
}

/** Where one is chosen the whole name is there to read, on as many lines as it needs: two long names can start the same. */
export async function expectWholeName(name: Locator) {
    const hidden = await name.evaluate((box) => [box.scrollWidth - box.clientWidth, box.scrollHeight - box.clientHeight]);
    expect(hidden, 'width and height of the name that is cut off').toEqual([0, 0]);
}
