"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { formatCurrencyFullSign } from "@/lib/utils/format";
import { PotIcon } from "@/components/common/IconTile";
import { PotSheet, type PotInput } from "@/components/sheets/PotSheet";
import { createPot } from "@/lib/data/actions/createPot";
import { MemberRepository } from "@/lib/data/repositories/MemberRepository";
import { DEFAULT_POT_ICON } from "@/lib/constants/icon-sets";
import { toast } from "sonner";

export function PotSwitcher() {
    const { account, accounts, switchAccount } = useAccount();
    const { db } = useSQLite();
    const [isOpen, setIsOpen] = useState(false);
    const [showPotSheet, setShowPotSheet] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    /** People in each pot, by pot id. Null until they are read, and when they cannot be. */
    const [peopleByPot, setPeopleByPot] = useState<Map<string, number> | null>(null);

    // Read each time the list opens, so it follows every change to the members of any pot.
    useEffect(() => {
        if (!isOpen || !db) return;
        let current = true;
        new MemberRepository(db).countPeopleByPot()
            .then((counts) => { if (current) setPeopleByPot(counts); })
            .catch((error) => console.error("Failed to count the members of the pots:", error));
        return () => { current = false; };
    }, [isOpen, db]);

    if (!account) return null;

    const handlePotChange = async (id: string) => {
        await switchAccount(id);
        setIsOpen(false);
    };

    const handleCreatePot = async (data: PotInput) => {
        if (!db) return;

        setIsCreating(true);
        try {
            const result = await createPot(db, { ...data, emoji: data.emoji ?? DEFAULT_POT_ICON });

            // Switch to the new pot
            await switchAccount(result.accountId);

            setShowPotSheet(false);
            setIsOpen(false);
            toast.success(`${data.name} created!`);
        } catch (error) {
            console.error('Failed to create pot:', error);
            toast.error('Failed to create pot');
        } finally {
            setIsCreating(false);
        }
    };

    const handleOpenCreateSheet = () => {
        setShowPotSheet(true);
        setIsOpen(false);
    };

    return (
        <div className="relative min-w-0">
            <button
                onClick={() => {
                    if (!isOpen) setPeopleByPot(null); // no old number while the new one is read
                    setIsOpen(!isOpen);
                }}
                className="flex max-w-full items-center gap-3 rounded-full bg-card pl-2 pr-4 py-1.5 ring-1 ring-border active:scale-95 transition-all hover:ring-primary/30 group"
            >
                <PotIcon icon={account.emoji} size={32} />
                <div className="flex min-w-0 flex-col items-start">
                    <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-wider leading-none mb-0.5">
                        Current Pot
                    </span>
                    <div className="flex max-w-full items-center gap-1">
                        <span className="min-w-0 text-sm font-bold text-foreground line-clamp-2 break-words">{account.name}</span>
                        <motion.span
                            animate={{ rotate: isOpen ? 180 : 0 }}
                            transition={{ duration: 0.2 }}
                            className="material-symbols-outlined text-muted-foreground"
                            style={{ fontSize: "18px" }}
                        >
                            keyboard_arrow_down
                        </motion.span>
                    </div>
                </div>
            </button>

            <AnimatePresence>
                {isOpen && (
                    <>
                        {/* Backdrop overlay */}
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="fixed inset-0 z-40"
                            onClick={() => setIsOpen(false)}
                        />

                        {/* Dropdown menu */}
                        <motion.div
                            initial={{ opacity: 0, y: -8, scale: 0.96 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -8, scale: 0.96 }}
                            transition={{ duration: 0.15, ease: "easeOut" }}
                            className="absolute top-full left-0 mt-2 w-72 rounded-2xl bg-card border border-border shadow-xl z-50 overflow-hidden"
                        >
                            <div className="p-2">
                                <p className="text-[10px] font-bold text-muted-foreground px-3 py-2 uppercase tracking-wider">
                                    Switch Pot
                                </p>

                                {accounts.map((pot) => {
                                    const isActive = pot.id === account.id;
                                    const people = peopleByPot && (peopleByPot.get(pot.id) ?? 0);

                                    return (
                                        <button
                                            key={pot.id}
                                            onClick={() => handlePotChange(pot.id)}
                                            className={`flex items-center gap-3 w-full rounded-xl p-3 transition-all ${
                                                isActive
                                                    ? "bg-primary/10 ring-1 ring-primary/20"
                                                    : "hover:bg-muted"
                                            }`}
                                        >
                                            <PotIcon icon={pot.emoji} size={40} />
                                            <div className="flex-1 min-w-0 text-left">
                                                <p className="font-bold text-sm text-foreground break-words">{pot.name}</p>
                                                <p className="text-xs text-muted-foreground">
                                                    <span className="whitespace-nowrap">{formatCurrencyFullSign(pot.balance, pot.currency)}</span>
                                                    {people !== null && ` · ${people} ${people === 1 ? "member" : "members"}`}
                                                </p>
                                            </div>
                                            {isActive && (
                                                <span className="material-symbols-outlined text-primary" style={{ fontSize: "20px" }}>
                                                    check_circle
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="border-t border-border p-2">
                                <button
                                    onClick={handleOpenCreateSheet}
                                    className="flex items-center gap-3 w-full rounded-xl p-3 hover:bg-muted transition-colors text-muted-foreground group"
                                >
                                    <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground/30 group-hover:border-primary/50 transition-colors">
                                        <span className="material-symbols-outlined text-muted-foreground group-hover:text-primary" style={{ fontSize: "20px" }}>
                                            add
                                        </span>
                                    </div>
                                    <span className="text-sm font-bold group-hover:text-foreground transition-colors">Create New Pot</span>
                                </button>
                            </div>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>

            {/* Create Pot Sheet */}
            <PotSheet
                isOpen={showPotSheet}
                onClose={() => setShowPotSheet(false)}
                onSubmit={handleCreatePot}
                isSubmitting={isCreating}
            />
        </div>
    );
}
