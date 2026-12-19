"use client";

import { useEffect, useState, useCallback } from "react";
import { useSQLite } from "../contexts/SQLiteContext";
import { useAccount } from "../contexts/AccountContext";
import { loadPotBalances, shown } from "../member-balances";
import { Member } from "../types";

export interface MemberWithStats extends Member {
    totalContributed: number; // top-ups
    pendingReimbursement: number; // expenses they paid, waiting to be paid back
    balance: number; // as the Members tab shows it: a minus is what they owe the pot
    isLowOnFunds: boolean; // they owe the pot
}

export function useMemberContributions() {
    const { db } = useSQLite();
    const { account } = useAccount();
    const [members, setMembers] = useState<MemberWithStats[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const fetchMemberContributions = useCallback(async () => {
        if (!db || !account) return;

        try {
            setIsLoading(true);
            // The Members tab's own numbers, so the two screens cannot disagree.
            const balances = await loadPotBalances(db, account);

            const membersWithStats: MemberWithStats[] = balances.members
                .filter((entry) => !entry.removed)
                .map((entry) => {
                    const balance = shown(entry.balance, account.currency);
                    return {
                        ...entry.member,
                        totalContributed: entry.paidIn - entry.ownPocket,
                        pendingReimbursement: entry.toBePaidBack,
                        balance,
                        isLowOnFunds: balance < 0,
                    };
                });

            // Sort: low funds first, then by contribution descending
            membersWithStats.sort((a, b) => {
                if (a.isLowOnFunds && !b.isLowOnFunds) return -1;
                if (!a.isLowOnFunds && b.isLowOnFunds) return 1;
                return b.totalContributed - a.totalContributed;
            });

            setMembers(membersWithStats);
        } catch (err) {
            console.error("Failed to fetch member contributions:", err);
        } finally {
            setIsLoading(false);
        }
    }, [db, account]);

    useEffect(() => {
        fetchMemberContributions();
    }, [fetchMemberContributions]);

    return { members, isLoading, refetch: fetchMemberContributions };
}
