export interface Currency {
    code: string;
    name: string;
    /** Sign in the currency picker, as in 2.1.1; the sign of the amounts when absent. */
    symbol?: string;
    /** Contribution shortcuts in the main unit; DEFAULT_QUICK_AMOUNTS when absent. */
    quickAmounts?: number[];
}

/**
 * Currencies a pot can be kept in. Decimals and symbols come from Intl
 * (lib/utils/format.ts), but the picker shows `symbol` where one is set here.
 * Quick amounts are round sums of roughly the same value as 50 / 100 / 200 /
 * 500 pounds or dollars.
 */
export const CURRENCIES: Currency[] = [
    { code: "GBP", name: "British Pound" },
    { code: "USD", symbol: "$", name: "US Dollar" },
    { code: "EUR", name: "Euro" },
    { code: "CAD", symbol: "C$", name: "Canadian Dollar" },
    { code: "AUD", name: "Australian Dollar" },
    { code: "NZD", name: "New Zealand Dollar" },
    { code: "JPY", name: "Japanese Yen", quickAmounts: [10000, 30000, 50000, 100000] },
    { code: "CNY", name: "Chinese Yuan", quickAmounts: [500, 1000, 2000, 5000] },
    { code: "HKD", name: "Hong Kong Dollar", quickAmounts: [500, 1000, 2000, 5000] },
    { code: "TWD", name: "New Taiwan Dollar", quickAmounts: [2000, 5000, 10000, 20000] },
    { code: "KRW", name: "South Korean Won", quickAmounts: [50000, 100000, 200000, 500000] },
    { code: "SGD", name: "Singapore Dollar" },
    { code: "INR", name: "Indian Rupee", quickAmounts: [5000, 10000, 20000, 50000] },
    { code: "CHF", name: "Swiss Franc" },
    { code: "SEK", name: "Swedish Krona", quickAmounts: [500, 1000, 2000, 5000] },
    { code: "NOK", name: "Norwegian Krone", quickAmounts: [500, 1000, 2000, 5000] },
    { code: "DKK", name: "Danish Krone", quickAmounts: [500, 1000, 2000, 5000] },
    { code: "MXN", name: "Mexican Peso", quickAmounts: [1000, 2000, 5000, 10000] },
    { code: "BRL", name: "Brazilian Real", quickAmounts: [200, 500, 1000, 2000] },
];

export const DEFAULT_QUICK_AMOUNTS = [50, 100, 200, 500];

export function quickAmountsFor(currency?: string): number[] {
    return CURRENCIES.find((c) => c.code === currency)?.quickAmounts ?? DEFAULT_QUICK_AMOUNTS;
}

// Default categories to create with new pots
export const DEFAULT_CATEGORIES = [
    { name: "Groceries", icon: "🛒", color: "#10B981" },
    { name: "Transport", icon: "🚆", color: "#3B82F6" },
    { name: "Rent", icon: "🏠", color: "#F59E0B" },
    { name: "Entertainment", icon: "🎭", color: "#EC4899" },
    { name: "Utilities", icon: "⚡", color: "#6366F1" },
    { name: "Dining Out", icon: "🍽️", color: "#F43F5E" },
];
