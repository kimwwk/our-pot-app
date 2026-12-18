import { parseLocalDate } from "@/lib/utils";

/**
 * Money is stored as an integer number of hundredths of the currency's main
 * unit, whatever the currency ("cents": $12.50 is 1250, ¥1,500 is 150000).
 * It is shown and typed with the currency's own decimals (0 for yen and won,
 * 2 for most) and symbol, both from Intl.
 */
const LOCALE = 'en-GB';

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

function currencyFormatter(currency: string): Intl.NumberFormat {
    let formatter = formatterCache.get(currency);
    if (!formatter) {
        const decimals = currencyDecimals(currency);
        formatter = new Intl.NumberFormat(LOCALE, {
            style: 'currency',
            currency,
            currencyDisplay: 'narrowSymbol',
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        });
        formatterCache.set(currency, formatter);
    }
    return formatter;
}

/** A stored amount for display: ¥98,765,432, -$12.50, £0.00. */
export function formatCurrency(amountInCents: number, currency: string = 'GBP'): string {
    return currencyFormatter(currency).format(amountInCents / 100);
}

/** The currency's own symbol: ¥, $, €, £, ₩, CHF, kr. */
export function currencySymbol(currency: string = 'GBP'): string {
    const part = currencyFormatter(currency).formatToParts(0).find((p) => p.type === 'currency');
    return part?.value ?? currency;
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
