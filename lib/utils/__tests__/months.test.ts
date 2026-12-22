import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';
import { monthBounds, monthKey, monthsToShow, startOfMonth } from '../months';

/**
 * Run lib/utils/months.ts in a fresh Node process whose clock is set to
 * `timeZone`, and return what `expression` gives there. Jest cannot change the
 * time zone of a running process, and CI runs in UTC, where a month worked out
 * in UTC by mistake would look right.
 */
function inTimeZone(timeZone: string, expression: string): unknown {
    const source = readFileSync(join(__dirname, '..', 'months.ts'), 'utf8');
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    const output = execFileSync(process.execPath, ['-e', `${outputText}\nprocess.stdout.write(JSON.stringify(${expression}));`], {
        env: { ...process.env, TZ: timeZone },
    });
    return JSON.parse(output.toString());
}

const keys = (months: Date[]) => months.map(monthKey);

describe('monthBounds', () => {
    it('covers the first to the last day of the month', () => {
        expect(monthBounds(new Date(2026, 2, 17))).toEqual({ start: '2026-03-01', end: '2026-04-01' });
        expect(monthBounds(new Date(2026, 2, 1))).toEqual({ start: '2026-03-01', end: '2026-04-01' });
        expect(monthBounds(new Date(2026, 2, 31, 23, 59))).toEqual({ start: '2026-03-01', end: '2026-04-01' });
    });

    it('rolls over into the next year in December', () => {
        expect(monthBounds(new Date(2026, 11, 31))).toEqual({ start: '2026-12-01', end: '2027-01-01' });
    });

    it('handles February in leap and common years', () => {
        expect(monthBounds(new Date(2028, 1, 29))).toEqual({ start: '2028-02-01', end: '2028-03-01' });
        expect(monthBounds(new Date(2026, 1, 28))).toEqual({ start: '2026-02-01', end: '2026-03-01' });
    });
});

describe('the month on the phone follows its time zone, not UTC', () => {
    // 2026-03-31 15:30 UTC is already 1 April 00:30 in Tokyo.
    it('in Tokyo, just after midnight on 1 April, it is April', () => {
        expect(inTimeZone('Asia/Tokyo', `monthBounds(new Date('2026-03-31T15:30:00Z'))`))
            .toEqual({ start: '2026-04-01', end: '2026-05-01' });
    });

    // 2026-04-01 09:30 UTC is still 31 March 23:30 in Honolulu.
    it('in Honolulu, just before midnight on 31 March, it is still March', () => {
        expect(inTimeZone('Pacific/Honolulu', `monthBounds(new Date('2026-04-01T09:30:00Z'))`))
            .toEqual({ start: '2026-03-01', end: '2026-04-01' });
    });

    it('the month bar moves on as soon as the new month starts on the phone', () => {
        const shown = inTimeZone('Asia/Tokyo', `monthsToShow('2026-01-05', '2026-03-31', new Date('2026-03-31T15:30:00Z')).map(monthKey)`) as string[];
        expect([shown[0], shown[6], shown[shown.length - 1]]).toEqual(['2025-10', '2026-04', '2026-09']);
    });

    it('on New Year in Auckland, the middle of the month bar is January of the new year', () => {
        // 2026-12-31 11:15 UTC is 1 January 2027 00:15 in Auckland (UTC+13 in summer).
        const shown = inTimeZone('Pacific/Auckland', `monthsToShow('2026-11-20', '2026-12-31', new Date('2026-12-31T11:15:00Z')).map(monthKey)`) as string[];
        expect([shown[0], shown[6], shown[shown.length - 1]]).toEqual(['2026-07', '2027-01', '2027-06']);
    });
});

describe('monthsToShow', () => {
    const today = new Date(2026, 11, 18);

    /** Six months before December 2026 to five after it, as in v2.1.1. */
    const usual = [
        '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
        '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05',
    ];

    it('is the six months before this one and the five after it', () => {
        expect(keys(monthsToShow(null, null, today))).toEqual(usual);
        expect(keys(monthsToShow('2026-11-30', '2026-12-18', today))).toEqual(usual);
    });

    it('starts at the oldest entry when that is further back, with every month in between', () => {
        expect(keys(monthsToShow('2025-10-02', '2026-12-01', today))).toEqual([
            '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', ...usual,
        ]);
    });

    it('reaches back years to the oldest entry', () => {
        const months = monthsToShow('2019-06-30', '2026-12-18', today);
        expect(months).toHaveLength(7 * 12 + 12);
        expect(monthKey(months[0])).toBe('2019-06');
        expect(monthKey(months[months.length - 1])).toBe('2027-05');
    });

    it('goes on to the newest entry when that is later still', () => {
        expect(keys(monthsToShow('2026-11-30', '2027-07-01', today))).toEqual([...usual, '2027-06', '2027-07']);
    });

    it('starts each month on its first day', () => {
        for (const month of monthsToShow('2026-01-31', '2026-12-18', today)) {
            expect(month).toEqual(startOfMonth(month));
        }
    });

    it('ignores a date it cannot read', () => {
        expect(keys(monthsToShow('not a date', '2026-13-01', today))).toEqual(usual);
    });
});
