"use client";

import { Member } from "@/lib/data/types";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { formatCurrency } from "@/lib/utils/format";
import { useMemberStats } from "@/lib/data/hooks/useMemberStats";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils/cn";

interface MemberCardProps {
    member: Member;
    onClick?: () => void;
}

export function MemberCard({ member, onClick }: MemberCardProps) {
    const { account } = useAccount();
    const { contributed, owedByKitty, isLoading } = useMemberStats(member.id);

    return (
        <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={onClick}
            className="flex flex-col items-center p-4 rounded-xl border bg-card hover:bg-accent transition-colors text-left w-full"
        >
            <MemberAvatar member={member} size={64} className="mb-3" />

            <h3 className="font-medium text-sm truncate w-full text-center">
                {member.name}
            </h3>

            {isLoading ? (
                <p className="text-xs text-muted-foreground mt-1">Loading...</p>
            ) : (
                <>
                    <p className="text-xs text-green-600 dark:text-green-400 mt-1">
                        {formatCurrency(contributed, account?.currency || "GBP")} contributed
                    </p>

                    {owedByKitty > 0 && (
                        <span className="mt-2 text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300 font-medium">
                            Owed {formatCurrency(owedByKitty, account?.currency || "GBP")}
                        </span>
                    )}
                </>
            )}
        </motion.button>
    );
}
