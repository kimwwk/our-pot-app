import { isCalendarDate } from '@/lib/utils';

describe('isCalendarDate', () => {
    it.each(['2026-03-02', '2026-12-31', '2028-02-29', '1999-01-01'])('accepts %s', (value) => {
        expect(isCalendarDate(value)).toBe(true);
    });

    it.each([
        ['blank', ''],
        ['no zero padding', '2026-3-2'],
        ['a month that does not exist', '2026-13-01'],
        ['a day that does not exist', '2026-02-30'],
        ['29 February in a common year', '2026-02-29'],
        ['a time on the end', '2026-03-02T10:00:00Z'],
        ['spaces around it', ' 2026-03-02 '],
        ['day first', '02-03-2026'],
        ['a word', 'yesterday'],
    ])('refuses %s', (_, value) => {
        expect(isCalendarDate(value)).toBe(false);
    });
});
