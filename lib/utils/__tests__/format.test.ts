import {
    currencyDecimals,
    currencySymbol,
    formatCurrency,
    formatCurrencyInPotList,
    formatDayInWords,
    formatTypedCurrency,
    parseCurrency,
    toAmountInput,
    toStoredAmount,
    typedCurrencySymbol,
} from '../format';
import { CURRENCIES, quickAmountsFor, DEFAULT_QUICK_AMOUNTS } from '@/lib/constants/pot';

// Amounts are stored in hundredths of the main unit whatever the currency:
// ¥98,765,432 is 9876543200, -$12,345,678.90 is -1234567890.

describe('currencyDecimals', () => {
    it.each([
        ['JPY', 0],
        ['KRW', 0],
        ['GBP', 2],
        ['USD', 2],
        ['EUR', 2],
        ['CHF', 2],
        ['INR', 2],
    ])('%s is written with %i decimals', (currency, decimals) => {
        expect(currencyDecimals(currency)).toBe(decimals);
    });

    it('never goes past 2 decimals, the precision amounts are stored with', () => {
        expect(currencyDecimals('KWD')).toBe(2); // Kuwaiti dinar: 3 in ISO 4217
    });

    it('knows every currency a pot can be kept in', () => {
        for (const { code } of CURRENCIES) {
            expect([0, 2]).toContain(currencyDecimals(code));
        }
    });
});

describe('currencySymbol', () => {
    it.each([
        ['JPY', '¥'],
        ['CNY', '¥'],
        ['GBP', '£'],
        ['USD', 'US$'],
        ['CAD', 'CA$'],
        ['AUD', 'A$'],
        ['EUR', '€'],
        ['KRW', '₩'],
        ['INR', '₹'],
        ['BRL', 'R$'],
        ['CHF', 'CHF'],
        ['SEK', 'kr'],
    ])('%s is %s', (currency, symbol) => {
        expect(currencySymbol(currency)).toBe(symbol);
    });
});

describe('formatCurrency', () => {
    it.each([
        // zero-decimal currencies
        [9876543200, 'JPY', '¥98,765,432'],
        [-1234567800, 'JPY', '-¥12,345,678'],
        [150000, 'JPY', '¥1,500'],
        [0, 'JPY', '¥0'],
        [5000000000, 'KRW', '₩50,000,000'],
        // two-decimal currencies
        [1250, 'GBP', '£12.50'],
        [0, 'EUR', '€0.00'],
        [9876543210, 'USD', 'US$98,765,432.10'],
        [-1234567890, 'EUR', '-€12,345,678.90'],
        [-1, 'CAD', '-CA$0.01'],
        [1250, 'AUD', 'A$12.50'],
        [1999, 'CHF', 'CHF\u00a019.99'], // Intl puts a no-break space after a letter symbol
    ])('%i in %s is %s', (cents, currency, shown) => {
        expect(formatCurrency(cents, currency)).toBe(shown);
    });

    it('rounds a stored fraction of a yen to whole yen', () => {
        expect(formatCurrency(123456, 'JPY')).toBe('¥1,235');
        expect(formatCurrency(123449, 'JPY')).toBe('¥1,234');
    });

    it('formats in pounds when no currency is given', () => {
        expect(formatCurrency(4250)).toBe('£42.50');
    });
});

describe('formatCurrencyInPotList', () => {
    it.each([
        // as in 2.1.1
        ['GBP', '£1,200.00'],
        ['USD', 'US$1,200.00'],
        ['EUR', '€1,200.00'],
        ['CAD', 'CA$1,200.00'],
        ['AUD', 'A$1,200.00'],
        // currencies added after it
        ['JPY', 'JP¥1,200'],
        ['CNY', 'CN¥1,200.00'],
        ['NZD', 'NZ$1,200.00'],
        ['HKD', 'HK$1,200.00'],
        ['SEK', 'SEK\u00a01,200.00'],
    ])('a pot in %s shows %s', (currency, shown) => {
        expect(formatCurrencyInPotList(120000, currency)).toBe(shown);
    });

    it('tells every currency a pot can be kept in from the others', () => {
        const signs = CURRENCIES.map(({ code }) => formatCurrencyInPotList(0, code).replace(/[\d.\s]/g, ''));
        expect(new Set(signs).size).toBe(CURRENCIES.length);
    });
});

describe('the sign while typing an amount, as in 2.1.1', () => {
    it.each([
        ['GBP', '£', '£50.00'],
        ['USD', '$', '$50.00'],
        ['EUR', '€', '€50.00'],
        ['CAD', 'CAD', 'CAD50.00'],
        ['AUD', 'AUD', 'AUD50.00'],
        // added after 2.1.1: the sign of the amounts
        ['JPY', '¥', '¥50'],
        ['CNY', '¥', '¥50.00'],
    ])('%s is typed next to %s', (currency, symbol, shown) => {
        expect(typedCurrencySymbol(currency)).toBe(symbol);
        expect(formatTypedCurrency(5000, currency)).toBe(shown);
    });
});

describe('toStoredAmount', () => {
    it.each([
        [1500, 'JPY', 150000],
        [98765432, 'JPY', 9876543200],
        [-12345678, 'JPY', -1234567800],
        [1500.4, 'JPY', 150000],
        [1500.5, 'JPY', 150100],
        [19.99, 'GBP', 1999],
        [0.1, 'USD', 10],
        [98765432.1, 'EUR', 9876543210],
        [-12345678.9, 'EUR', -1234567890],
        [12.345, 'GBP', 1235],
    ])('%d %s is stored as %i', (amount, currency, stored) => {
        expect(toStoredAmount(amount, currency)).toBe(stored);
    });

    it('rounds halves away from zero, the same for negative amounts', () => {
        expect(toStoredAmount(-1500.5, 'JPY')).toBe(-150100);
    });

    it('never gives -0', () => {
        expect(Object.is(toStoredAmount(-0.4, 'JPY'), 0)).toBe(true);
    });
});

describe('parseCurrency', () => {
    it.each([
        ['¥98,765,432', 'JPY', 9876543200],
        ['-¥12,345,678', 'JPY', -1234567800],
        ['1500', 'JPY', 150000],
        ['1500.7', 'JPY', 150100],
        ['12.50', 'GBP', 1250],
        ['£12.5', 'GBP', 1250],
        ['$98,765,432.10', 'USD', 9876543210],
        ['-€12,345,678.90', 'EUR', -1234567890],
        ['0.1', 'EUR', 10],
        ['', 'GBP', 0],
        ['abc', 'JPY', 0],
    ])('"%s" in %s is stored as %i', (typed, currency, stored) => {
        expect(parseCurrency(typed, currency)).toBe(stored);
    });

    it('reads back exactly what formatCurrency shows, in every pot currency', () => {
        for (const { code } of CURRENCIES) {
            const step = 10 ** (2 - currencyDecimals(code));
            for (const cents of [9876543200, -1234567800, 1999 * step, -1 * step, 0]) {
                expect(parseCurrency(formatCurrency(cents, code), code)).toBe(cents);
            }
        }
    });
});

describe('toAmountInput', () => {
    it.each([
        [150000, 'JPY', '1500'],
        [9876543200, 'JPY', '98765432'],
        [123456, 'JPY', '1235'],
        [1250, 'GBP', '12.5'],
        [1999, 'USD', '19.99'],
        [-1999, 'USD', '19.99'],
        [9876543210, 'EUR', '98765432.1'],
    ])('%i in %s is typed as "%s"', (cents, currency, typed) => {
        expect(toAmountInput(cents, currency)).toBe(typed);
    });

    it('stores back what it shows', () => {
        expect(parseCurrency(toAmountInput(150000, 'JPY'), 'JPY')).toBe(150000);
        expect(parseCurrency(toAmountInput(1999, 'GBP'), 'GBP')).toBe(1999);
    });
});

describe('formatDayInWords', () => {
    const now = new Date(2026, 11, 19, 23, 59);

    it.each([
        ['2026-12-19', 'Today, 19 Dec'],
        ['2026-12-18', 'Yesterday, 18 Dec'],
        ['2026-12-14', 'Mon, 14 Dec'],
        ['2026-12-20', 'Sun, 20 Dec'],
        ['2025-12-18', 'Thu, 18 Dec 2025'],
        ['2026-12-18T10:00:00.000Z', 'Yesterday, 18 Dec'],
    ])('%s is "%s"', (stored, shown) => {
        expect(formatDayInWords(stored, now)).toBe(shown);
    });

    it('yesterday stays yesterday over New Year', () => {
        expect(formatDayInWords('2025-12-31', new Date(2026, 0, 1, 0, 1))).toBe('Yesterday, 31 Dec 2025');
    });

    it('shows a date an older version saved wrongly as it is stored', () => {
        expect(formatDayInWords('2026-3-2', now)).toBe('2026-3-2');
        expect(formatDayInWords('', now)).toBe('No date');
    });
});

describe('quickAmountsFor', () => {
    it('offers round yen sums, not ¥50', () => {
        expect(quickAmountsFor('JPY')).toEqual([10000, 30000, 50000, 100000]);
    });

    it('falls back to 50 / 100 / 200 / 500', () => {
        expect(quickAmountsFor('GBP')).toEqual(DEFAULT_QUICK_AMOUNTS);
        expect(quickAmountsFor(undefined)).toEqual(DEFAULT_QUICK_AMOUNTS);
    });
});

describe('CURRENCIES', () => {
    it('has every currency the owner asked for, once', () => {
        const codes = CURRENCIES.map((c) => c.code);
        expect(new Set(codes).size).toBe(codes.length);
        expect(codes).toEqual(expect.arrayContaining([
            'GBP', 'USD', 'EUR', 'CAD', 'AUD',
            'JPY', 'CNY', 'HKD', 'TWD', 'KRW', 'SGD', 'CHF', 'NZD', 'INR', 'MXN', 'BRL', 'SEK', 'NOK', 'DKK',
        ]));
    });
});
