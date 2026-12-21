"use client";

import { useRouter } from "next/navigation";
import { useMemberBalances } from "@/lib/data/hooks/useMemberBalances";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { shown } from "@/lib/data/member-balances";
import { formatCurrency } from "@/lib/utils/format";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { EmptyState } from "@/components/common/EmptyState";
import { Users } from "lucide-react";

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

    const members = balances.members
        .filter((entry) => !entry.removed)
        .map((entry) => ({
            ...entry.member,
            totalContributed: entry.paidIn - entry.ownPocket, // top-ups
            pendingReimbursement: entry.toBePaidBack,
            balance: shown(entry.balance, currency), // a minus is what they need to top up
        }))
        .sort((a, b) => b.totalContributed - a.totalContributed);

    if (members.length === 0) {
        return (
            <EmptyState
                icon={Users}
                title="No Members Yet"
                description="Add household members to start tracking contributions and shared expenses"
                action={{
                    label: "Add Members",
                    onClick: () => router.push("/settings")
                }}
            />
        );
    }

    const lowFundsMembers = members.filter(m => m.balance < 0);
    const healthyMembers = members.filter(m => m.balance >= 0);
    const maxContribution = Math.max(...members.map(m => m.totalContributed), 1);

    return (
        <div className="space-y-3">
            {/* Low Funds Warning Cards */}
            {lowFundsMembers.map((member, index) => (
                <motion.div
                    key={member.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.05 }}
                    className="group relative overflow-hidden rounded-2xl bg-card p-4 shadow-md ring-1 ring-border"
                >
                    {/* Warning accent bar */}
                    <div className="absolute left-0 top-0 bottom-0 w-1 bg-warning group-hover:w-1.5 transition-all" />

                    <div className="flex items-center gap-3">
                        <MemberAvatar member={member} size={40} />

                        {/* Info: the name gives way so the amounts always show in full */}
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                                <span className="text-sm font-bold text-foreground truncate">
                                    {member.name}
                                </span>
                                <span className="shrink-0 text-[10px] font-bold text-warning bg-warning/10 px-1.5 py-0.5 rounded uppercase">
                                    Low
                                </span>
                                <span className="ml-auto shrink-0 whitespace-nowrap text-sm font-bold text-primary">
                                    {formatCurrency(member.totalContributed, currency)}
                                </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Needs to top up <span className="whitespace-nowrap text-sm font-bold text-warning">{formatCurrency(-member.balance, currency)}</span>
                            </p>
                            {/* What they owe the pot already takes this into account */}
                            {member.pendingReimbursement > 0 && (
                                <p className="text-xs text-muted-foreground">
                                    After taking off <span className="whitespace-nowrap">{formatCurrency(member.pendingReimbursement, currency)}</span> they paid
                                </p>
                            )}
                        </div>
                    </div>
                </motion.div>
            ))}

            {/* Healthy Members Card */}
            {healthyMembers.length > 0 && (
                <div className="bg-card rounded-2xl border border-border overflow-hidden">
                    {healthyMembers.map((member, index) => {
                        const progressPercent = (member.totalContributed / maxContribution) * 100;

                        return (
                            <motion.div
                                key={member.id}
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: (lowFundsMembers.length + index) * 0.05 }}
                                className={cn(
                                    "px-4 py-3 flex items-center gap-3",
                                    index !== healthyMembers.length - 1 && "border-b border-border"
                                )}
                            >
                                <MemberAvatar member={member} size={36} />

                                {/* Name and Progress */}
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <span className="text-sm font-semibold text-foreground truncate">
                                            {member.name}
                                        </span>
                                        <span className="shrink-0 whitespace-nowrap text-sm font-bold text-primary">
                                            {formatCurrency(member.totalContributed, currency)}
                                        </span>
                                    </div>

                                    {/* Progress bar and status */}
                                    <div className="flex items-center gap-2">
                                        <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                                            <div
                                                className="h-full bg-primary/60 rounded-full transition-all"
                                                style={{ width: `${progressPercent}%` }}
                                            />
                                        </div>
                                        {member.pendingReimbursement > 0 && (
                                            <span className="text-[10px] text-warning font-medium shrink-0 whitespace-nowrap">
                                                To be paid back {formatCurrency(member.pendingReimbursement, currency)}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </motion.div>
                        );
                    })}
                </div>
            )}

        </div>
    );
}
