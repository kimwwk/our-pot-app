/**
 * Widest average width of one character of an amount, as a share of the font
 * size, in the app's font (Plus Jakarta Sans) at weights 600-800. Typical
 * amounts measure 0.52-0.60; zero is the widest digit (0.69), so 0.7 keeps
 * even "-€100,000,000.00" inside its box.
 */
export const CHAR_WIDTH_EM = 0.7;

/**
 * CSS font size for one line of text that has to fit the width of its box:
 * `maxPx`, or smaller when the text would not fit at that size.
 *
 * The size is relative to the width of the nearest size container (`cqw`), so
 * the text's box must sit inside one (Tailwind's `@container`). See FitText.
 *
 * `chars` is the length to count when part of the text is drawn smaller: a
 * character at half the size counts as half.
 *
 * Android's WebView multiplies the result by the phone's font size setting, so
 * the size that fits is divided by it first (see readTextZoom).
 */
export function fitFontSize(text: string, maxPx: number, chars: number = text.length): string {
    const fitsAt = 100 / (Math.max(chars, 1) * CHAR_WIDTH_EM);
    return `min(${maxPx}px, calc(${Number(fitsAt.toFixed(2))}cqw / var(--text-zoom, 1)))`;
}

/**
 * Put the phone's font size setting in the CSS variable --text-zoom: 1.3 when
 * it is at 130%. The WebView enlarges every font size, so give the page 16px for
 * a moment and see what it becomes. The size it has by itself does not tell: in
 * a browser that is the user's default font size, which enlarges nothing here.
 * Once is enough: Android opens the app's screen again when the setting changes.
 */
export function readTextZoom() {
    const page = document.documentElement;
    page.style.fontSize = '16px';
    const zoom = parseFloat(getComputedStyle(page).fontSize) / 16 || 1;
    page.style.removeProperty('font-size');
    page.style.setProperty('--text-zoom', String(zoom));
}
