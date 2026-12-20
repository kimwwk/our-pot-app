"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, Loader2, Users } from "lucide-react";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { useMemberBalances } from "@/lib/data/hooks/useMemberBalances";
import { useMembers } from "@/lib/data/hooks/useMembers";
import { shown, type MemberBalance, type PotBalances } from "@/lib/data/member-balances";
import { ManageMembersSheet } from "@/components/sheets/ManageMembersSheet";
import { MemberDetailSheet } from "@/components/sheets/MemberDetailSheet";
import { Member } from "@/lib/data/types";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { EmptyState } from "@/components/common/EmptyState";
import { FitText } from "@/components/common/FitText";
import { AMBER, Amount, GREEN, MemberLeft, memberSentence, money } from "@/components/features/members/MemberLeft";
import { formatDate } from "@/lib/utils/format";
import { cn } from "@/lib/utils";

/** Opened from Home and from Settings. The back arrow does the same as Android's back. */
export default function MembersPage() {
    const { account, reloadAccount } = useAccount();
    const { balances, since, error } = useMemberBalances();
    const { members } = useMembers();
    const [selectedMember, setSelectedMember] = useState<Member | null>(null);
    const [isManaging, setIsManaging] = useState(false);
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
    const hasEntries = !!balances && (balances.spent !== 0 || balances.cash !== 0);

    return (
        <div className="pt-4 pb-24 space-y-4">
            <div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => router.back()}
                            aria-label="Back"
                            className="-my-0.5 -ml-2.5 h-10 w-10 rounded-full flex items-center justify-center text-foreground hover:bg-muted active:scale-95 transition-all"
                        >
                            <ArrowLeft className="h-5 w-5" />
                        </button>
                        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Members</h1>
                    </div>
                    <Button
                        size="sm"
                        className="rounded-lg h-9 px-3 text-xs shrink-0"
                        onClick={() => setIsManaging(true)}
                    >
                        Add or Edit
                    </Button>
                </div>
                {people.length > 0 && (
                    <p className="text-[13px] text-muted-foreground">
                        {people.length === 1 ? "1 person" : `${people.length} people, spending split equally`}
                    </p>
                )}
            </div>

            {!balances ? (
                <p className="text-sm text-muted-foreground">The members could not be loaded. Try again in a moment.</p>
            ) : people.length === 0 ? (
                <EmptyState
                    icon={Users}
                    title="No members yet"
                    description="Add the people who share this pot to see how much each has left."
                    action={{ label: "Add Members", onClick: () => setIsManaging(true) }}
                />
            ) : (
                <>
                    <LeftInThePot balances={balances} currency={currency} />

                    <div className="space-y-2.5">
                        {people.map((entry) => (
                            <MemberCard
                                key={entry.member.id}
                                entry={entry}
                                currency={currency}
                                onClick={() => setSelectedMember(entry.member)}
                            />
                        ))}
                    </div>

                    {hasEntries ? (
                        <div className="px-1 text-[13px] text-muted-foreground">
                            <p>Put in − used = left.</p>
                            <p>Tap a person to see their entries.</p>
                            <HowItIsWorkedOut balances={balances} since={since} currency={currency} />
                        </div>
                    ) : (
                        <p className="px-1 text-[13px] text-muted-foreground">
                            No entries yet. Use Add Funds or Expense on Home to start.
                        </p>
                    )}
                </>
            )}

            <MemberDetailSheet
                member={selectedMember}
                isOpen={!!selectedMember}
                onClose={() => setSelectedMember(null)}
            />

            <ManageMembersSheet
                isOpen={isManaging}
                onClose={() => setIsManaging(false)}
                members={members}
                onUpdate={reloadAccount}
            />
        </div>
    );
}

/** The same amount as Home's total: the money in the pot, less what people paid themselves and is not marked as paid back. */
function leftInThePot(balances: PotBalances): number {
    return balances.cash - balances.notPaidBack;
}

function LeftInThePot({ balances, currency }: { balances: PotBalances; currency: string }) {
    const left = shown(leftInThePot(balances), currency);
    const moreUsedThanPutIn = shown(balances.cash, currency) < 0;

    return (
        <section className="rounded-2xl bg-card ring-1 ring-border px-4 py-3.5">
            <h2 className="text-sm text-muted-foreground">Left in the pot</h2>
            <FitText
                text={money(left, currency)}
                maxPx={32}
                className={cn("font-extrabold tracking-tight", left > 0 ? GREEN : left < 0 ? AMBER : "text-foreground")}
            />
            {left < 0 && (
                <p className="mt-1 text-[13px] text-foreground">
                    {moreUsedThanPutIn ? "More was used than put in." : "People paid more with their own money than the pot has now."}
                </p>
            )}
            {shown(balances.notPaidBack, currency) > 0 && (
                <p className="mt-1 text-[13px] text-muted-foreground">
                    <Amount>{money(balances.cash, currency)}</Amount> in the pot now
                    − <Amount>{money(balances.notPaidBack, currency)}</Amount> people paid with their own money
                </p>
            )}
        </section>
    );
}

function MemberCard({ entry, currency, onClick }: { entry: MemberBalance; currency: string; onClick: () => void }) {
    const { member, removed, paidIn, share } = entry;
    const usedMoreThanPutIn = shown(entry.balance, currency) < 0;
    const needsToPutIn = usedMoreThanPutIn && !removed;
    const hasAmounts = shown(paidIn, currency) !== 0 || shown(share, currency) !== 0;
    const usedPercent = usedMoreThanPutIn ? 100 : paidIn > 0 ? Math.min((share / paidIn) * 100, 100) : 0;

    return (
        <button
            onClick={onClick}
            aria-label={memberSentence(entry, currency)}
            className={cn(
                "w-full text-left rounded-2xl bg-card px-4 py-3.5 ring-1 transition-all active:scale-[0.99]",
                needsToPutIn ? "ring-warning/50" : "ring-border"
            )}
        >
            <div className="flex items-center gap-3">
                <MemberAvatar member={member} size={44} />
                <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-semibold leading-snug text-foreground break-words">{member.name}</p>
                    <MemberLeft entry={entry} currency={currency} className="text-base leading-snug" />
                    {removed && <p className="text-xs text-muted-foreground">No longer in this pot</p>}
                </div>
            </div>

            {hasAmounts && (
                <>
                    <div className="mt-3 h-2 rounded-full bg-muted-foreground/20 overflow-hidden">
                        <div
                            className={cn("h-full rounded-full", needsToPutIn ? "bg-warning" : "bg-muted-foreground/70")}
                            style={{ width: `${usedPercent}%` }}
                        />
                    </div>
                    <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-[13px] text-muted-foreground">
                        <span>Put in <b className="font-bold text-foreground"><Amount>{money(paidIn, currency)}</Amount></b></span>
                        <span>Used <b className="font-bold text-foreground"><Amount>{money(share, currency)}</Amount></b></span>
                    </div>
                </>
            )}
        </button>
    );
}

function HowItIsWorkedOut({ balances, since, currency }: { balances: PotBalances; since: string | null; currency: string }) {
    const [isOpen, setIsOpen] = useState(false);
    const { members, spent, share, cash, notFromMembers, notPaidBack, markedCompleted } = balances;
    const amount = (value: number, end = "") => <Amount>{money(value, currency) + end}</Amount>;
    /** "Ken ¥23,600, Mina ¥8,400.", leaving out anyone with nothing to show. */
    const each = (value: (entry: MemberBalance) => number) => {
        const people = members.filter((entry) => shown(value(entry), currency) > 0);
        return people.length > 0 && people.map((entry, i) => (
            <Fragment key={entry.member.id}>
                {i > 0 && " "}{entry.member.name}&nbsp;{amount(value(entry), i < people.length - 1 ? "," : ".")}
            </Fragment>
        ));
    };
    const notMarkedPaidBack = each((entry) => entry.ownPocket);
    const usedMore = each((entry) => entry.rounding);
    const belowZero = members.filter((entry) => shown(entry.balance, currency) < 0);

    return (
        <>
            <button
                onClick={() => setIsOpen(!isOpen)}
                aria-expanded={isOpen}
                className="flex items-center gap-1 py-3 font-medium text-foreground"
            >
                How this is worked out
                <ChevronDown aria-hidden="true" className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")} />
            </button>
            {isOpen && (
                <dl className="space-y-3 pb-2 [&_dt]:font-bold [&_dt]:text-foreground">
                    <div>
                        <dt>Put in</dt>
                        <dd>
                            Money a person added to the pot, plus what they paid for the pot with their own money. When
                            the pot pays it back, it no longer counts as put in.
                            {notMarkedPaidBack && <> Not marked as paid back: {notMarkedPaidBack}</>}
                        </dd>
                    </div>
                    <div>
                        <dt>Used</dt>
                        <dd>
                            {members.length === 1 ? (
                                <>Everything spent: {amount(spent, ".")}</>
                            ) : (
                                <>Everything spent, split equally: {amount(spent)} between {members.length} people is {amount(share)} each.</>
                            )}
                            {usedMore && <> It does not divide evenly, so some used a little more: {usedMore}</>}
                        </dd>
                    </div>
                    {members.length > 1 && (
                        <div>
                            <dt>Joined late</dt>
                            <dd>
                                Someone who joined late is still counted for the whole time
                                {since && <>, from the first entry on {formatDate(since)}</>}.
                            </dd>
                        </div>
                    )}
                    <div>
                        <dt>Left in the pot</dt>
                        <dd>
                            The same amount as on Home.
                            {notPaidBack !== 0 && (
                                <> The pot has {amount(cash)} now, but {amount(notPaidBack)} that people paid with their
                                own money is not marked as paid back, so it is taken off.</>
                            )}
                            {" "}What people have left
                            {belowZero.length > 0 && (belowZero.some((entry) => entry.removed)
                                ? ", minus how much more some used than they put in,"
                                : ", minus what people need to put in,")} adds up to {amount(cash - notFromMembers, ".")}
                            {notFromMembers !== 0 && (
                                <> Another {amount(notFromMembers)} was put in by The Pot, not by a person.</>
                            )}
                        </dd>
                    </div>
                    {markedCompleted !== 0 && (
                        <div>
                            <dt>Marked completed</dt>
                            <dd>
                                {amount(markedCompleted)} that people paid with their own money is marked completed. The
                                app cannot tell if the pot already paid it back, so it counts as not paid back. If it was
                                paid back, open the entry in Transactions and set Paid by to The Pot.
                            </dd>
                        </div>
                    )}
                    {members.some((entry) => entry.removed) && (
                        <div>
                            <dt>No longer in this pot</dt>
                            <dd>
                                Someone who was removed but has entries here is still counted equally in everything
                                spent, also after they left.
                            </dd>
                        </div>
                    )}
                </dl>
            )}
        </>
    );
}
