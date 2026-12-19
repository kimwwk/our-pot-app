"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Info, Loader2, PiggyBank, Plus, Users } from "lucide-react";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { useMemberBalances } from "@/lib/data/hooks/useMemberBalances";
import type { MemberBalance, PotBalances } from "@/lib/data/member-balances";
import { MemberDetailSheet } from "@/components/sheets/MemberDetailSheet";
import { Member } from "@/lib/data/types";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { EmptyState } from "@/components/common/EmptyState";
import { FitText } from "@/components/common/FitText";
import { formatCurrency, formatDate, toStoredAmount } from "@/lib/utils/format";
import { cn } from "@/lib/utils";

/**
 * An amount rounded to what the screen can show. A yen pot can hold fractions
 * of a yen from before it switched to yen: less than half a yen counts as 0,
 * so it never reads "-¥0" or "owes the pot ¥0".
 */
function shown(amount: number, currency: string): number {
    return toStoredAmount(amount / 100, currency);
}

function money(amount: number, currency: string): string {
    return formatCurrency(shown(amount, currency), currency);
}

function initials(name: string): string {
    return name.split(" ").map((word) => word[0]).join("").toUpperCase().slice(0, 2);
}

export default function MembersPage() {
    const { account } = useAccount();
    const { balances, since, error } = useMemberBalances();
    const [selectedMember, setSelectedMember] = useState<Member | null>(null);
    const router = useRouter();
    const currency = account?.currency || "GBP";

    if (!balances && !error) {
        return (
            <div className="flex items-center justify-center min-h-[50vh]">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    const people = balances?.members ?? [];

    return (
        <div className="pt-4 pb-24 space-y-4">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Members</h1>
                    {since && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                            All entries since {formatDate(since)}
                        </p>
                    )}
                </div>
                <Button
                    size="sm"
                    className="rounded-lg h-9 px-3 text-xs shrink-0"
                    onClick={() => router.push("/settings")}
                >
                    <Plus className="h-3.5 w-3.5 mr-1.5" />
                    Add Member
                </Button>
            </div>

            {!balances ? (
                <p className="text-sm text-muted-foreground">The members could not be loaded. Try again in a moment.</p>
            ) : people.length === 0 ? (
                <EmptyState
                    icon={Users}
                    title="No members yet"
                    description="Add the people who share this pot to see what each has paid in and their share."
                    action={{ label: "Add Members", onClick: () => router.push("/settings") }}
                />
            ) : (
                <>
                    <div className="grid grid-cols-3 divide-x divide-border rounded-2xl bg-card ring-1 ring-border">
                        <Stat
                            label="In the pot"
                            value={money(balances.cash, currency)}
                            note="cash"
                            valueClassName={shown(balances.cash, currency) < 0 ? "text-warning" : "text-primary"}
                        />
                        <Stat label="Spent" value={money(balances.spent, currency)} note="all entries" />
                        <Stat label="Fair share" value={money(balances.share, currency)} note="each · equal" />
                    </div>

                    <div className="space-y-2">
                        {people.map((entry) => (
                            <MemberCard
                                key={entry.member.id}
                                entry={entry}
                                count={people.length}
                                currency={currency}
                                onClick={() => setSelectedMember(entry.member)}
                            />
                        ))}
                    </div>

                    <WhoOwesWhom balances={balances} currency={currency} />
                </>
            )}

            <MemberDetailSheet
                member={selectedMember}
                isOpen={!!selectedMember}
                onClose={() => setSelectedMember(null)}
            />
        </div>
    );
}

function Stat({ label, value, note, valueClassName }: { label: string; value: string; note: string; valueClassName?: string }) {
    return (
        <div className="min-w-0 px-1.5 py-2 text-center">
            <p className="text-[10px] font-bold text-muted-foreground">{label}</p>
            <div className="mt-0.5">
                <FitText text={value} maxPx={15} className={cn("text-center font-extrabold text-foreground", valueClassName)} />
            </div>
            <p className="text-[10px] text-muted-foreground truncate">{note}</p>
        </div>
    );
}

function MemberCard({ entry, count, currency, onClick }: {
    entry: MemberBalance;
    count: number;
    currency: string;
    onClick: () => void;
}) {
    const { member } = entry;
    const balance = shown(entry.balance, currency);
    const rounding = shown(entry.rounding, currency);
    const status = balance > 0 ? "Ahead" : balance < 0 ? "Owes" : "Even";

    return (
        <button
            onClick={onClick}
            className={cn(
                "w-full text-left rounded-2xl bg-card px-3 py-2.5 ring-1 transition-all active:scale-[0.99]",
                balance < 0 ? "ring-warning/40" : "ring-border"
            )}
        >
            <div className="flex items-center gap-2.5">
                <Avatar className="h-8 w-8 border border-border shrink-0">
                    <AvatarImage src={member.avatar_url} />
                    <AvatarFallback className="text-xs bg-muted">{initials(member.name)}</AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-foreground truncate">{member.name}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                        Share 1/{count}{entry.removed && " · removed"}
                    </p>
                </div>
                <span className={cn(
                    "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                    balance > 0 && "bg-primary/10 text-primary",
                    balance < 0 && "bg-warning/10 text-warning",
                    balance === 0 && "bg-muted text-muted-foreground"
                )}>
                    {status}
                </span>
            </div>

            <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-border">
                <Figure
                    label="Paid in"
                    value={money(entry.paidIn, currency)}
                    note={entry.ownPocket > 0 ? undefined : "top-ups"}
                />
                <Figure
                    label="Share"
                    value={money(entry.share, currency)}
                    note={rounding > 0 ? `+${money(rounding, currency)} rounding` : "of spending"}
                />
                <Figure
                    label="Balance"
                    value={`${balance > 0 ? "+" : ""}${money(balance, currency)}`}
                    note={balance > 0 ? "pot owes them" : balance < 0 ? "owes the pot" : "even"}
                    valueClassName={balance > 0 ? "text-primary" : balance < 0 ? "text-warning" : undefined}
                />
            </div>

            {entry.ownPocket > 0 && (
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Paid in includes <span className="whitespace-nowrap">{money(entry.ownPocket, currency)}</span> from their own pocket.
                </p>
            )}
        </button>
    );
}

function Figure({ label, value, note, valueClassName }: { label: string; value: string; note?: string; valueClassName?: string }) {
    return (
        <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
            <FitText text={value} maxPx={14} className={cn("font-extrabold text-foreground", valueClassName)} />
            {note && <p className="text-[10px] text-muted-foreground truncate">{note}</p>}
        </div>
    );
}

function WhoOwesWhom({ balances, currency }: { balances: PotBalances; currency: string }) {
    const owing = balances.members.filter((m) => shown(m.balance, currency) < 0).sort((a, b) => a.balance - b.balance);
    const owed = balances.members.filter((m) => shown(m.balance, currency) > 0).sort((a, b) => b.balance - a.balance);
    const together = balances.members.reduce((sum, m) => sum + m.balance, 0);
    const homeBalance = balances.cash - balances.notPaidBack;

    return (
        <section>
            <h2 className="px-1 mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">Who owes whom</h2>
            <div className="rounded-2xl bg-card ring-1 ring-border px-3 py-2.5 space-y-1.5">
                {owing.map((entry) => (
                    <Line
                        key={entry.member.id}
                        icon={
                            <Avatar className="h-[22px] w-[22px] shrink-0">
                                <AvatarFallback className="text-[10px] bg-warning/10 text-warning">{initials(entry.member.name)}</AvatarFallback>
                            </Avatar>
                        }
                        text={`${entry.member.name} owes the pot`}
                        amount={money(-entry.balance, currency)}
                        amountClassName="text-warning"
                    />
                ))}
                {owed.map((entry) => (
                    <Line
                        key={entry.member.id}
                        icon={<PiggyBank className="h-[18px] w-[18px] mx-0.5 shrink-0 text-primary" />}
                        text={`The pot owes ${entry.member.name}`}
                        amount={money(entry.balance, currency)}
                    />
                ))}
                {balances.notFromMembers !== 0 && (
                    <Line
                        icon={<PiggyBank className="h-[18px] w-[18px] mx-0.5 shrink-0 text-muted-foreground" />}
                        text="Deposits not from a member"
                        amount={money(balances.notFromMembers, currency)}
                    />
                )}
                {owing.length === 0 && owed.length === 0 && (
                    <p className="text-sm text-foreground py-0.5">Everyone is even.</p>
                )}

                <div className="flex gap-1.5 pt-1.5 text-[11px] text-muted-foreground">
                    <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
                    <div className="space-y-1">
                        <p>
                            Balance = paid in − share. All balances together
                            {balances.notFromMembers !== 0 && (
                                <>, plus <Amount>{money(balances.notFromMembers, currency)}</Amount> not from a member,</>
                            )}
                            {" "}= <Amount>{money(together + balances.notFromMembers, currency)}</Amount>, the cash in the pot.
                        </p>
                        <p>Everyone shares all spending equally, including from before they joined.</p>
                        {balances.markedCompleted !== 0 && (
                            <p>
                                <Amount>{money(balances.markedCompleted, currency)}</Amount> that members paid is marked
                                completed, so it counts as their own money. If the pot already paid it back, edit the
                                expense and set Paid by to The Pot.
                            </p>
                        )}
                        {balances.notPaidBack !== 0 && (
                            <p>
                                Home shows <Amount>{money(homeBalance, currency)}</Amount>: the cash
                                less <Amount>{money(balances.notPaidBack, currency)}</Amount> members
                                paid themselves that is not marked as paid back.
                            </p>
                        )}
                    </div>
                </div>
            </div>
        </section>
    );
}

/** An amount inside a sentence, kept on one line. */
function Amount({ children }: { children: string }) {
    return <span className="whitespace-nowrap">{children}</span>;
}

function Line({ icon, text, amount, amountClassName }: { icon: React.ReactNode; text: string; amount: string; amountClassName?: string }) {
    return (
        <div className="flex items-center gap-2 py-0.5">
            {icon}
            <span className="flex-1 min-w-0 break-words text-[13px] text-foreground">{text}</span>
            <span className={cn("shrink-0 whitespace-nowrap text-[13px] font-bold text-foreground", amountClassName)}>{amount}</span>
        </div>
    );
}
