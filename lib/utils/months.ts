/**
 * Calendar months for the activity list.
 *
 * A transaction's `date` is the day on the phone's calendar when it happened
 * (YYYY-MM-DD, see getTodayDateString), so months are worked out in the
 * phone's time zone and compared as text, never converted through UTC.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** The first day of the month that `date` falls in, at local midnight. */
export function startOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** "YYYY-MM" for the month `date` falls in. */
export function monthKey(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/**
 * The dates that belong to the month `date` falls in: from `start`
 * (inclusive) to `end` (exclusive), both YYYY-MM-DD.
 */
export function monthBounds(date: Date): { start: string; end: string } {
    const next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    return { start: `${monthKey(date)}-01`, end: `${monthKey(next)}-01` };
}

/** The month a stored transaction date is in, or null if it is not a date. */
function monthOfStoredDate(stored: string | null): Date | null {
    const match = stored ? /^(\d{4})-(\d{2})/.exec(stored) : null;
    if (!match) return null;
    const month = Number(match[2]);
    if (month < 1 || month > 12) return null;
    return new Date(Number(match[1]), month - 1, 1);
}

/**
 * The months to choose from, oldest first: the six before the month of `today`,
 * that month and the five after it, and further back or on when an entry is.
 */
export function monthsToShow(oldest: string | null, newest: string | null, today: Date = new Date()): Date[] {
    const thisMonth = startOfMonth(today);
    const first = monthOfStoredDate(oldest);
    const last = monthOfStoredDate(newest);
    const sixBefore = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 6, 1);
    const fiveAfter = new Date(thisMonth.getFullYear(), thisMonth.getMonth() + 5, 1);
    const from = first && first < sixBefore ? first : sixBefore;
    const to = last && last > fiveAfter ? last : fiveAfter;

    const months: Date[] = [];
    for (let m = from; m <= to; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
        months.push(m);
    }
    return months;
}
