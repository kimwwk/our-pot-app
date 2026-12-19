"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { useSQLite } from "./SQLiteContext";
import { AccountRepository } from "../repositories/AccountRepository";
import { Account } from "../types";

interface AccountContextData {
    account: Account | null;
    accounts: Account[]; // All available accounts for pot switcher
    isLoading: boolean;
    switchAccount: (id: string) => Promise<void>;
    reloadAccount: () => Promise<void>;
}

const AccountContext = createContext<AccountContextData>({
    account: null,
    accounts: [],
    isLoading: true,
    switchAccount: async () => { },
    reloadAccount: async () => { },
});

export const useAccount = () => useContext(AccountContext);

export const AccountProvider: React.FC<{ children: React.ReactNode }> = ({
    children,
}) => {
    const { db, isInitialized } = useSQLite();
    const [account, setAccount] = useState<Account | null>(null);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    // The pot the user last chose, set as soon as they choose it (null until
    // they switch). Whatever was on screen when a reload was asked for, it loads
    // this pot, so it never puts the user back on one they have left.
    const chosenPotId = useRef<string | null>(null);

    /** Returns whether the pot asked for could be read. */
    const fetchAccount = async (id?: string): Promise<boolean> => {
        if (!db || !isInitialized) {
            setIsLoading(false);
            return false;
        }

        try {
            const repo = new AccountRepository(db);

            // Always fetch all accounts for PotSwitcher
            const all = await repo.getAll();
            setAccounts(all);

            if (id) {
                const found = await repo.getById(id);
                if (!found) return false;
                // Ignored if the user chose another pot while this one was read.
                if ((chosenPotId.current ?? id) === id) {
                    setAccount(found);
                    localStorage.setItem("activeAccountId", id);
                }
            } else {
                // Fetch default or first available
                const savedId = localStorage.getItem("activeAccountId");
                if (savedId) {
                    const found = await repo.getById(savedId);
                    if (found) {
                        setAccount(found);
                    } else {
                        // Saved ID invalid, fallback
                        if (all.length > 0) {
                            setAccount(all[0]);
                            localStorage.setItem("activeAccountId", all[0].id);
                        }
                    }
                } else {
                    if (all.length > 0) {
                        setAccount(all[0]);
                        localStorage.setItem("activeAccountId", all[0].id);
                    }
                }
            }
            return true;
        } catch (err) {
            console.error("Failed to load account", err);
            return false;
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (isInitialized) {
            fetchAccount();
        }
    }, [isInitialized, db]);

    const switchAccount = async (id: string) => {
        chosenPotId.current = id;
        setIsLoading(true);
        const opened = await fetchAccount(id);
        // The switch failed: the pot on screen is still the open one.
        if (!opened && chosenPotId.current === id) chosenPotId.current = account?.id ?? null;
    };

    const reloadAccount = async () => {
        await fetchAccount(chosenPotId.current ?? account?.id);
    }

    return (
        <AccountContext.Provider value={{ account, accounts, isLoading, switchAccount, reloadAccount }}>
            {children}
        </AccountContext.Provider>
    );
};
