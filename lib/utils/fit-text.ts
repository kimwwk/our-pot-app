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
 */
export function fitFontSize(text: string, maxPx: number, chars: number = text.length): string {
    const fitsAt = 100 / (Math.max(chars, 1) * CHAR_WIDTH_EM);
    return `min(${maxPx}px, ${Number(fitsAt.toFixed(2))}cqw)`;
}
