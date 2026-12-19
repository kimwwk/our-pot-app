"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSQLite } from "../contexts/SQLiteContext";
import { useAccount } from "../contexts/AccountContext";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { Transaction } from "../types";
import { monthBounds, monthsToShow } from "@/lib/utils/months";

/**
 * The month on screen and the pot's transactions in it, read from the
 * database each time the month is shown, and the months there are to choose
 * from (every month from the oldest entry to the newest, and always this
 * month). Switching pots goes back to this month, which every pot has.
 */
export function useMonthTransactions() {
    const { db } = useSQLite();
    const { account } = useAccount();
    const [month, setMonth] = useState(() => new Date());
    const [monthPotId, setMonthPotId] = useState(account?.id);
    if (account?.id !== monthPotId) {
        setMonthPotId(account?.id);
        setMonth(new Date());
    }
    const [transactions, setTransactions] = useState<Transaction[]>([]);
    const [dateRange, setDateRange] = useState<{ oldest: string | null; newest: string | null }>({ oldest: null, newest: null });
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const [reloads, setReloads] = useState(0);

    const { start, end } = monthBounds(month);

    useEffect(() => {
        if (!db || !account) return;
        // A reply for a month the user has already left must not replace the one on screen.
        let current = true;
        const repo = new TransactionRepository(db);

        (async () => {
            try {
                const rows = await repo.getInDateRange(account.id, start, end);
                const range = await repo.getDateRange(account.id);
                if (!current) return;
                setTransactions(rows);
                setDateRange(range);
                setError(null);
            } catch (err) {
                if (current) setError(err as Error);
            } finally {
                if (current) setIsLoading(false);
            }
        })();

        return () => {
            current = false;
        };
    }, [db, account, start, end, reloads]);

    const months = useMemo(
        () => monthsToShow(dateRange.oldest, dateRange.newest),
        [dateRange.oldest, dateRange.newest]
    );

    const refetch = useCallback(() => setReloads((n) => n + 1), []);

    return { month, setMonth, transactions, months, isLoading, error, refetch };
}
