"use client";

import { useState, useMemo } from "react";
import { TransactionList } from "@/components/features/transactions/TransactionList";
import { MonthSlider } from "@/components/features/transactions/MonthSlider";
import { useMonthTransactions } from "@/lib/data/hooks/useMonthTransactions";
import { AddExpenseSheet, type NewExpense } from "@/components/sheets/AddExpenseSheet";
import { AddContributeSheet } from "@/components/sheets/AddContributeSheet";
import { EditExpenseSheet } from "@/components/sheets/EditExpenseSheet";
import { EditContributionSheet } from "@/components/sheets/EditContributionSheet";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { useAccount } from "@/lib/data/contexts/AccountContext";
import { TransactionRepository } from "@/lib/data/repositories/TransactionRepository";
import { MemberRepository } from "@/lib/data/repositories/MemberRepository";
import { statusForNewExpense } from "@/lib/data/expense-status";
import { generateId } from "@/lib/utils/ulid";
import { toast } from "sonner";
import { formatCurrency, toStoredAmount } from "@/lib/utils/format";
import { shown } from "@/lib/data/member-balances";
import { FitText } from "@/components/common/FitText";

export default function TransactionsPage() {
    const { month: selectedMonth, setMonth: setSelectedMonth, transactions, months, isLoading, refetch } = useMonthTransactions();
    const { db } = useSQLite();
    const { account, reloadAccount } = useAccount();

    const [showAddExpense, setShowAddExpense] = useState(false);
    const [showContribute, setShowContribute] = useState(false);
    const [editingTransactionId, setEditingTransactionId] = useState<string | null>(null);

    const editingTransaction = useMemo(() => {
        if (!editingTransactionId) return null;
        return transactions.find(t => t.id === editingTransactionId);
    }, [editingTransactionId, transactions]);

    const handleAddExpense = async (data: NewExpense) => {
        if (!db || !account) return;

        try {
            const transactionRepo = new TransactionRepository(db);
            const memberRepo = new MemberRepository(db);
            const cents = toStoredAmount(data.amount, account.currency);

            const member = await memberRepo.getById(data.memberId);
            const status = statusForNewExpense(member);

            await transactionRepo.create({
                id: generateId(),
                account_id: account.id,
                member_id: data.memberId,
                category_id: data.categoryId,
                type: "EXPENSE",
                amount: Math.abs(cents),
                merchant: data.description,
                description: data.description,
                note: data.note,
                date: data.date,
                status: status,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
            });

            toast.success("Expense added");
            await reloadAccount();
            refetch();
        } catch (err) {
            console.error(err);
            toast.error("Failed to add expense");
        }
    };

    const handleTransactionUpdated = () => {
        reloadAccount();
        refetch();
    };

    const currency = account?.currency || "GBP";

    // Calculate month stats, from the amounts as the list shows them
    const monthStats = useMemo(() => {
        let spent = 0;
        let funded = 0;

        transactions.forEach(t => {
            if (t.type === 'EXPENSE') {
                spent += shown(Math.abs(t.amount), currency);
            } else if (t.type === 'DEPOSIT') {
                funded += shown(t.amount, currency);
            }
        });

        return { spent, funded, balance: funded - spent };
    }, [transactions, currency]);

    return (
        <div className="space-y-0">
            {/* Month Slider */}
            <MonthSlider
                months={months}
                selectedMonth={selectedMonth}
                onMonthChange={setSelectedMonth}
            />

            {/* Summary Stats Bar */}
            <div className="bg-card border-y border-border">
                <div className="flex divide-x divide-border">
                    <div className="flex-1 min-w-0 py-3 px-2 flex flex-col items-center justify-center">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-0.5">
                            Spent
                        </span>
                        <FitText
                            text={`-${formatCurrency(monthStats.spent, account?.currency || "GBP")}`}
                            maxPx={14}
                            className="text-center leading-5 font-bold text-destructive"
                        />
                    </div>
                    <div className="flex-1 min-w-0 py-3 px-2 flex flex-col items-center justify-center bg-muted/30">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-0.5">
                            Funded
                        </span>
                        <FitText
                            text={`+${formatCurrency(monthStats.funded, account?.currency || "GBP")}`}
                            maxPx={14}
                            className="text-center leading-5 font-bold text-primary"
                        />
                    </div>
                    <div className="flex-1 min-w-0 py-3 px-2 flex flex-col items-center justify-center">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-0.5">
                            Balance
                        </span>
                        <FitText
                            text={`${formatCurrency(monthStats.balance, account?.currency || "GBP")}`}
                            maxPx={14}
                            className="text-center leading-5 font-bold text-foreground"
                        />
                    </div>
                </div>
            </div>

            {/* Transaction List */}
            <div className="pt-4">
                <TransactionList
                    transactions={transactions}
                    isLoading={isLoading}
                    onTransactionClick={(id) => setEditingTransactionId(id)}
                    onAddClick={() => setShowAddExpense(true)}
                />
            </div>

            {/* Sheets */}
            <AddExpenseSheet
                isOpen={showAddExpense}
                onClose={() => setShowAddExpense(false)}
                onSubmit={handleAddExpense}
            />

            <AddContributeSheet
                isOpen={showContribute}
                onClose={() => setShowContribute(false)}
                onSuccess={handleTransactionUpdated}
            />

            {editingTransaction?.type === "EXPENSE" && (
                <EditExpenseSheet
                    transactionId={editingTransactionId}
                    isOpen={!!editingTransactionId}
                    onClose={() => setEditingTransactionId(null)}
                    onSuccess={handleTransactionUpdated}
                />
            )}

            {editingTransaction?.type === "DEPOSIT" && (
                <EditContributionSheet
                    transactionId={editingTransactionId}
                    isOpen={!!editingTransactionId}
                    onClose={() => setEditingTransactionId(null)}
                    onSuccess={handleTransactionUpdated}
                />
            )}
        </div>
    );
}
