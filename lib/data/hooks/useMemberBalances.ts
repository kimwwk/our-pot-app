"use client";

import { useEffect, useState } from "react";
import { useSQLite } from "../contexts/SQLiteContext";
import { useAccount } from "../contexts/AccountContext";
import { loadPotBalances, type PotBalances } from "../member-balances";

interface Result {
    accountId: string;
    /** Null when they could not be read. */
    balances: PotBalances | null;
}

/**
 * The current pot's member balances. Read again whenever the account is
 * reloaded. Null while they load; `error` says the last read failed.
 */
export function useMemberBalances() {
    const { db } = useSQLite();
    const { account } = useAccount();
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        if (!db || !account) return;
        // A late reply for a pot the user has left must not replace the one on screen.
        let current = true;

        (async () => {
            try {
                const balances = await loadPotBalances(db, account);
                if (current) setResult({ accountId: account.id, balances });
            } catch (err) {
                console.error("Failed to load member balances:", err);
                if (current) setResult({ accountId: account.id, balances: null });
            }
        })();

        return () => {
            current = false;
        };
    }, [db, account]);

    // Another pot's numbers, or its error, are never shown while the current one loads.
    const shown = result && result.accountId === account?.id ? result : null;
    return {
        balances: shown?.balances ?? null,
        error: !!shown && !shown.balances,
    };
}
