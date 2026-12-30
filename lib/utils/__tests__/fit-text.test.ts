import { fitFontSize, CHAR_WIDTH_EM } from '../fit-text';

/** The font size fitFontSize gives inside a box `width` px wide. */
function sizeIn(text: string, maxPx: number, width: number, chars?: number): number {
    const match = fitFontSize(text, maxPx, chars).match(/^min\((\d+)px, ([\d.]+)cqw\)$/);
    if (!match) throw new Error(`unexpected CSS: ${fitFontSize(text, maxPx)}`);
    return Math.min(Number(match[1]), (Number(match[2]) / 100) * width);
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
        expect(fitFontSize('', 20)).toMatch(/^min\(20px, [\d.]+cqw\)$/);
    });
});
