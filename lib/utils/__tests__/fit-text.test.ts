/** @jest-environment jsdom */
import { fitFontSize, readTextZoom, CHAR_WIDTH_EM } from '../fit-text';

/** The font size on the screen inside a box `width` px wide, on a phone that enlarges fonts by `textZoom`. */
function sizeIn(text: string, maxPx: number, width: number, chars?: number, textZoom = 1): number {
    const css = fitFontSize(text, maxPx, chars);
    const match = css.match(/^min\((\d+)px, calc\(([\d.]+)cqw \/ var\(--text-zoom, 1\)\)\)$/);
    if (!match) throw new Error(`unexpected CSS: ${css}`);
    return Math.min(Number(match[1]), (Number(match[2]) / 100) * width / textZoom) * textZoom;
}

describe('fitFontSize', () => {
    it('keeps the full size when the text fits', () => {
        expect(sizeIn('¥12,345', 60, 312)).toBe(60);
    });

    it.each([
        ['¥98,765,432', 312],
        ['-¥12,345,678', 312],
        ['-€100,000,000.00', 88],
        ['JP¥98,765,432.00', 152],
    ])('shrinks %s so it fits %ipx at the widest character width', (text, width) => {
        const size = sizeIn(text, 60, width);
        expect(size).toBeLessThan(60);
        expect(text.length * CHAR_WIDTH_EM * size).toBeLessThanOrEqual(width + 0.5);
    });

    it('shrinks longer text more', () => {
        expect(sizeIn('-¥12,345,678', 60, 312)).toBeLessThan(sizeIn('¥98,765,432', 60, 312));
    });

    it('gives more room to text that is partly drawn at half the size', () => {
        expect(sizeIn('US$1,200.00', 60, 312)).toBeCloseTo(40.5, 1);
        expect(sizeIn('US$1,200.00', 60, 312, 9.5)).toBeCloseTo(46.9, 1); // ".00" counts as 1.5
    });

    it('copes with empty text', () => {
        expect(sizeIn('', 20, 312)).toBe(20);
    });

    it.each([1.3, 2])('still fits when the phone enlarges fonts by %d, and is not smaller than without', (textZoom) => {
        expect(sizeIn('US$1,200.00', 60, 312, 9.5, textZoom)).toBeCloseTo(46.9, 1); // already as wide as its box
        expect(sizeIn('£5', 60, 312, 2, textZoom)).toBeCloseTo(60 * textZoom); // room to grow
    });
});

describe('readTextZoom', () => {
    const page = document.documentElement;
    afterEach(() => {
        jest.restoreAllMocks();
        page.removeAttribute('style');
    });

    /** A page without a font size of its own has the browser's default; Android's WebView enlarges either. */
    function browserWith({ defaultFont = 16, enlargedBy = 1 }) {
        jest.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
            const fontSize = parseFloat((element as HTMLElement).style.fontSize) || defaultFont;
            return { fontSize: `${fontSize * enlargedBy}px` } as CSSStyleDeclaration;
        });
    }

    it.each([1, 1.3, 2])('is %d when the phone enlarges fonts by that', (enlargedBy) => {
        browserWith({ enlargedBy });
        readTextZoom();
        expect(page.style.getPropertyValue('--text-zoom')).toBe(String(enlargedBy));
    });

    it.each([12, 20])('is 1 in a browser with a default font of %dpx, and the page keeps that font', (defaultFont) => {
        browserWith({ defaultFont });
        readTextZoom();
        expect(page.style.getPropertyValue('--text-zoom')).toBe('1');
        expect(page.style.fontSize).toBe('');
    });
});
