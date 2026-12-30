import { isCalendarDate, parseLocalDate } from "@/lib/utils";

/**
 * Money is stored as an integer number of hundredths of the currency's main
 * unit, whatever the currency ("cents": $12.50 is 1250, ¥1,500 is 150000).
 * It is shown and typed with the currency's own decimals (0 for yen and won,
 * 2 for most) and symbol, both from Intl.
 */
const LOCALE = 'en-GB';

/**
 * The dollars of version 2.1.1, with the sign it showed while typing an amount.
 * In amounts it wrote US$, CA$ and A$, where Intl's short sign is "$" for each.
 */
const TYPED_DOLLAR_SIGNS: Record<string, string> = { USD: '$', CAD: 'CAD', AUD: 'AUD' };

const decimalsCache = new Map<string, number>();
const formatterCache = new Map<string, Intl.NumberFormat>();

/** Decimal places the currency is written with: 0 for JPY and KRW, 2 for most (never more than 2). */
export function currencyDecimals(currency: string = 'GBP'): number {
    let decimals = decimalsCache.get(currency);
    if (decimals === undefined) {
        const intl = new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).resolvedOptions();
        decimals = Math.min(intl.maximumFractionDigits ?? 2, 2);
        decimalsCache.set(currency, decimals);
    }
    return decimals;
}

function currencyFormatter(currency: string, currencyDisplay: 'symbol' | 'narrowSymbol'): Intl.NumberFormat {
    const key = `${currency} ${currencyDisplay}`;
    let formatter = formatterCache.get(key);
    if (!formatter) {
        const decimals = currencyDecimals(currency);
        formatter = new Intl.NumberFormat(LOCALE, {
            style: 'currency',
            currency,
            currencyDisplay,
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        });
        formatterCache.set(key, formatter);
    }
    return formatter;
}

function amountFormatter(currency: string): Intl.NumberFormat {
    return currencyFormatter(currency, currency in TYPED_DOLLAR_SIGNS ? 'symbol' : 'narrowSymbol');
}

/** A stored amount for display: ¥98,765,432, -US$12.50, £0.00. */
export function formatCurrency(amountInCents: number, currency: string = 'GBP'): string {
    return amountFormatter(currency).format(amountInCents / 100);
}

/** A stored amount with the full sign, where currencies stand side by side: JP¥1,500, CN¥12.50, HK$12.50. No two pot currencies share one. */
export function formatCurrencyFullSign(amountInCents: number, currency: string = 'GBP'): string {
    return currencyFormatter(currency, 'symbol').format(amountInCents / 100);
}

/** The symbol amounts are shown with: ¥, US$, CA$, €, £, ₩, CHF, kr. */
export function currencySymbol(currency: string = 'GBP'): string {
    const part = amountFormatter(currency).formatToParts(0).find((p) => p.type === 'currency');
    return part?.value ?? currency;
}

/** The symbol next to an amount being typed: $, CAD, AUD, and currencySymbol for the rest. */
export function typedCurrencySymbol(currency: string = 'GBP'): string {
    return TYPED_DOLLAR_SIGNS[currency] ?? currencySymbol(currency);
}

/** A stored amount with the symbol it is typed with: $50.00, CAD50.00, ¥1,500. */
export function formatTypedCurrency(amountInCents: number, currency: string = 'GBP'): string {
    return formatCurrency(amountInCents, currency).replace(currencySymbol(currency), typedCurrencySymbol(currency));
}

/** An amount in the currency's main unit (1500 for ¥1,500) as stored, rounded to the currency's decimals. */
export function toStoredAmount(amount: number, currency: string = 'GBP'): number {
    const decimals = currencyDecimals(currency);
    const rounded = Math.sign(amount) * Math.round(Math.abs(amount) * 10 ** decimals);
    return rounded * 10 ** (2 - decimals) + 0; // + 0 turns -0 into 0
}

/** What a person typed or pasted ("¥1,500", "12.50") as a stored amount; 0 if it holds no number. */
export function parseCurrency(displayAmount: string, currency: string = 'GBP'): number {
    const decimal = parseFloat(displayAmount.replace(/[^0-9.-]/g, ''));
    if (isNaN(decimal)) return 0;
    return toStoredAmount(decimal, currency);
}

/** A stored amount as the amount input holds it: "1500" for ¥1,500, "12.5" for $12.50. */
export function toAmountInput(amountInCents: number, currency: string = 'GBP'): string {
    const decimals = currencyDecimals(currency);
    return String(Number((Math.abs(amountInCents) / 100).toFixed(decimals)));
}

export function formatDate(dateStr: string): string {
    if (!dateStr) return '';
    const date = parseLocalDate(dateStr);
    return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    }).format(date);
}

/**
 * A stored day for someone checking it: "Today, 19 Dec", "Yesterday, 18 Dec",
 * "Mon, 14 Dec", and the year when it is not this one. A date an older version
 * saved wrongly is shown as it is stored.
 */
export function formatDayInWords(dateStr: string, now: Date = new Date()): string {
    const stored = dateStr.split('T')[0];
    if (!isCalendarDate(stored)) return dateStr || 'No date';
    const date = parseLocalDate(stored);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // Rounded: a day on which the clocks change has 23 or 25 hours.
    const daysAgo = Math.round((today.getTime() - date.getTime()) / 86_400_000);
    const word = daysAgo === 0 ? 'Today'
        : daysAgo === 1 ? 'Yesterday'
        : date.toLocaleDateString('en-GB', { weekday: 'short' });
    const day = date.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    });
    return `${word}, ${day}`;
}

export function formatDateTime(dateStr: string): string {
    if (!dateStr) return '';
    // For ISO datetime strings, keep using new Date() as they include timezone info
    const date = dateStr.includes('T') ? new Date(dateStr) : parseLocalDate(dateStr);
    return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    }).format(date);
}
