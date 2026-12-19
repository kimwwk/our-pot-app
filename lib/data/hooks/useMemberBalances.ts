"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useSQLite } from "../contexts/SQLiteContext";
import { useAccount } from "../contexts/AccountContext";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { loadPotBalances, type PotBalances } from "../member-balances";

/** The current pot's member balances, and the date of its oldest entry (null if none). */
export function useMemberBalances() {
    const { db } = useSQLite();
    const { account } = useAccount();
    const [loaded, setLoaded] = useState<{ accountId: string; balances: PotBalances; since: string | null } | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    // Only the latest request may set the state: a late reply for a pot the user has left is dropped.
    const latestRequest = useRef(0);

    const fetchBalances = useCallback(async () => {
        if (!db || !account) return;
        const request = ++latestRequest.current;

        try {
            setIsLoading(true);
            const balances = await loadPotBalances(db, account);
            const { oldest } = await new TransactionRepository(db).getDateRange(account.id);
            if (request !== latestRequest.current) return;
            setLoaded({ accountId: account.id, balances, since: oldest });
        } catch (err) {
            console.error("Failed to load member balances:", err);
        } finally {
            if (request === latestRequest.current) setIsLoading(false);
        }
    }, [db, account]);

    useEffect(() => {
        fetchBalances();
    }, [fetchBalances]);

    // Another pot's numbers are never shown while the current one loads.
    const current = loaded && loaded.accountId === account?.id ? loaded : null;
    return { balances: current?.balances ?? null, since: current?.since ?? null, isLoading, refetch: fetchBalances };
}
