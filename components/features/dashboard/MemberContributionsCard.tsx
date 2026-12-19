"use client";

import { useRouter } from "next/navigation";
import { useMemberBalances } from "@/lib/data/hooks/useMemberBalances";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { shown } from "@/lib/data/member-balances";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { EmptyState } from "@/components/common/EmptyState";
import { Amount, MemberLeft, money } from "@/components/features/members/MemberLeft";
import { Users } from "lucide-react";

/** Each person's line from the Members tab, those who need to put in first. */
export function MemberContributionsCard() {
    const router = useRouter();
    const { balances, error } = useMemberBalances();
    const { account } = useAccount();
    const currency = account?.currency || "GBP";

    if (error) {
        return <p className="px-1 text-sm text-muted-foreground">The members could not be loaded. Try again in a moment.</p>;
    }

    if (!balances) {
        return (
            <div className="bg-card rounded-2xl p-4 border border-border">
                <div className="animate-pulse space-y-3">
                    <div className="h-4 bg-muted rounded w-1/3" />
                    <div className="h-14 bg-muted rounded" />
                    <div className="h-14 bg-muted rounded" />
                </div>
            </div>
        );
    }

    const people = balances.members.filter((entry) => !entry.removed);

    if (people.length === 0) {
        return (
            <EmptyState
                icon={Users}
                title="No Members Yet"
                description="Add the people who share this pot to see how much each has left."
                action={{
                    label: "Add Members",
                    onClick: () => router.push("/settings")
                }}
            />
        );
    }

    const needToPutIn = people.filter((entry) => shown(entry.balance, currency) < 0);
    const others = people.filter((entry) => shown(entry.balance, currency) >= 0);

    return (
        <div className="space-y-3">
            {/* People who need to put in */}
            {needToPutIn.map((entry, index) => (
                <motion.div
                    key={entry.member.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.05 }}
                    className="relative overflow-hidden rounded-2xl bg-card px-4 py-3 shadow-md ring-1 ring-border"
                >
                    {/* Warning accent bar */}
                    <div className="absolute left-0 top-0 bottom-0 w-1 bg-warning" />

                    <div className="flex items-center gap-3">
                        <MemberAvatar member={entry.member} size={40} />
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-foreground break-words">{entry.member.name}</p>
                            <MemberLeft entry={entry} currency={currency} className="text-sm" />
                            {entry.toBePaidBack > 0 && (
                                <p className="text-xs text-muted-foreground">
                                    <Amount>{money(entry.toBePaidBack, currency)}</Amount> they paid is already counted
                                </p>
                            )}
                        </div>
                    </div>
                </motion.div>
            ))}

            {/* Everyone else */}
            {others.length > 0 && (
                <div className="bg-card rounded-2xl border border-border overflow-hidden">
                    {others.map((entry, index) => (
                        <motion.div
                            key={entry.member.id}
                            initial={{ opacity: 0, x: -8 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: (needToPutIn.length + index) * 0.05 }}
                            className={cn(
                                "px-4 py-3 flex items-center gap-3",
                                index !== others.length - 1 && "border-b border-border"
                            )}
                        >
                            <MemberAvatar member={entry.member} size={40} />
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-foreground break-words">{entry.member.name}</p>
                                <MemberLeft entry={entry} currency={currency} className="text-sm" />
                                {entry.toBePaidBack > 0 && (
                                    <p className="text-xs text-muted-foreground">
                                        To be paid back <Amount>{money(entry.toBePaidBack, currency)}</Amount>
                                    </p>
                                )}
                            </div>
                        </motion.div>
                    ))}
                </div>
            )}
        </div>
    );
}
