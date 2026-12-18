import { getTodayDateString } from "@/lib/utils";

/**
 * What the AI API is told about the pot with every chat request (the
 * `potContext` body field of our-pot-api's POST /api/chat): its currency, so
 * amounts are drafted in it (whole numbers for yen), and the phone's local
 * date, so "today" and "yesterday" mean the user's days. No ledger data.
 */
export interface PotContext {
    currency: string;
    today: string;
}

/** The request body fields for the current pot; none before a pot is loaded. */
export function potContextBody(account: { currency: string } | null): { potContext?: PotContext } {
    if (!account) return {};
    return { potContext: { currency: account.currency, today: getTodayDateString() } };
}
