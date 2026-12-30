import { BaseRepository } from "./BaseRepository";
import { Transaction } from "../types";
import { currencyDecimals } from "@/lib/utils/format";

export interface TransactionFilters {
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    memberId?: string;
    type?: 'EXPENSE' | 'DEPOSIT';
    limit?: number;
    offset?: number;
}

/** The sum of a pot's live transactions that share a payer, type and status. */
export interface PayerTotal {
    member_id: string;
    type: string;
    status: string;
    total: number;
}

/**
 * SQL for a transaction's amount as it is shown in `currency`, for totals that
 * are the sum of the entries on screen. Amounts in yen or won are shown whole,
 * but one saved before its pot switched to yen can hold a fraction: ¥1,000.40
 * reads ¥1,000 and counts as that. ROUND rounds halves as formatCurrency does.
 */
export function shownAmountSql(currency: string | undefined): string {
    const coin = 10 ** (2 - currencyDecimals(currency));
    return coin === 1 ? "amount" : `(CAST(ROUND(amount / ${coin}.0) AS INTEGER) * ${coin})`;
}

/** Totals add up the amounts as they are shown in the `currency` given; without one, as they are stored. */
export class TransactionRepository extends BaseRepository {

    async getAllByAccount(accountId: string, filters?: TransactionFilters): Promise<Transaction[]> {
        let query = `SELECT * FROM transactions WHERE account_id = ? AND deleted_at IS NULL`;
        const params: unknown[] = [accountId];

        if (filters) {
            if (filters.startDate) {
                query += ` AND date >= ?`;
                params.push(filters.startDate);
            }
            if (filters.endDate) {
                query += ` AND date <= ?`;
                params.push(filters.endDate);
            }
            if (filters.categoryId) {
                query += ` AND category_id = ?`;
                params.push(filters.categoryId);
            }
            if (filters.memberId) {
                query += ` AND member_id = ?`;
                params.push(filters.memberId);
            }
            if (filters.type) {
                query += ` AND type = ?`;
                params.push(filters.type);
            }
        }

        query += ` ORDER BY date DESC, created_at DESC`;

        if (filters?.limit) {
            query += ` LIMIT ?`;
            params.push(filters.limit);

            if (filters?.offset) {
                query += ` OFFSET ?`;
                params.push(filters.offset);
            }
        }

        return this.executeQuery<Transaction>(query, params);
    }

    /**
     * The pot's live transactions dated from `start` (inclusive) to `end`
     * (exclusive), newest first. Dates are YYYY-MM-DD, compared as text.
     */
    async getInDateRange(accountId: string, start: string, end: string): Promise<Transaction[]> {
        return this.executeQuery<Transaction>(
            `SELECT * FROM transactions
             WHERE account_id = ? AND deleted_at IS NULL
             AND date >= ? AND date < ?
             ORDER BY date DESC, created_at DESC`,
            [accountId, start, end]
        );
    }

    /**
     * The dates of the pot's oldest and newest live transactions, null when it
     * has none. Rows whose date is not YYYY-MM-DD are left out: a blank date
     * sorts before every real one and would hide the whole history.
     */
    async getDateRange(accountId: string): Promise<{ oldest: string | null; newest: string | null }> {
        const row = await this.executeSingle<{ oldest: string | null; newest: string | null }>(
            `SELECT MIN(date) AS oldest, MAX(date) AS newest
             FROM transactions
             WHERE account_id = ? AND deleted_at IS NULL
             AND date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*'
             AND substr(date, 6, 2) BETWEEN '01' AND '12'`,
            [accountId]
        );
        return { oldest: row?.oldest ?? null, newest: row?.newest ?? null };
    }

    async getById(id: string): Promise<Transaction | null> {
        return this.executeSingle<Transaction>(
            `SELECT * FROM transactions WHERE id = ?`,
            [id]
        );
    }

    async create(transaction: Transaction): Promise<void> {
        await this.executeNonQuery(
            `INSERT INTO transactions (id, account_id, member_id, category_id, type, amount, merchant, description, note, date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [transaction.id, transaction.account_id, transaction.member_id, transaction.category_id, transaction.type, transaction.amount, transaction.merchant, transaction.description, transaction.note, transaction.date, transaction.status, transaction.created_at, transaction.updated_at]
        );
    }

    async update(id: string, changes: Partial<Transaction>): Promise<void> {
        const fields = Object.keys(changes)
            .filter(key => key !== 'id')
            .map(key => `${key} = ?`)
            .join(', ');

        if (!fields) return;

        const values = Object.keys(changes)
            .filter(key => key !== 'id')
            .map(key => (changes as Record<string, unknown>)[key]);

        const now = new Date().toISOString();

        await this.executeNonQuery(
            `UPDATE transactions SET ${fields}, updated_at = ? WHERE id = ?`,
            [...values, now, id]
        );
    }

    async softDelete(id: string): Promise<void> {
        const now = new Date().toISOString();
        await this.executeNonQuery(
            `UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?`,
            [now, now, id]
        );
    }

    async search(accountId: string, searchTerm: string): Promise<Transaction[]> {
        const term = `%${searchTerm}%`;
        return this.executeQuery<Transaction>(
            `SELECT * FROM transactions
       WHERE account_id = ?
       AND deleted_at IS NULL
       AND (merchant LIKE ? OR description LIKE ? OR note LIKE ?)
       ORDER BY date DESC`,
            [accountId, term, term, term]
        );
    }

    // Member-specific methods for reimbursement tracking

    async updateStatus(id: string, status: Transaction['status']): Promise<void> {
        const now = new Date().toISOString();
        await this.executeNonQuery(
            `UPDATE transactions SET status = ?, updated_at = ? WHERE id = ?`,
            [status, now, id]
        );
    }

    async getPendingReimbursementsByMember(memberId: string): Promise<Transaction[]> {
        return this.executeQuery<Transaction>(
            `SELECT * FROM transactions
             WHERE member_id = ?
             AND status = 'pending_reimbursement'
             AND deleted_at IS NULL
             ORDER BY date DESC`,
            [memberId]
        );
    }

    async getContributionsByMember(memberId: string, currency?: string): Promise<number> {
        const result = await this.executeSingle<{ total: number | null }>(
            `SELECT COALESCE(SUM(${shownAmountSql(currency)}), 0) as total
             FROM transactions
             WHERE member_id = ?
             AND type = 'DEPOSIT'
             AND deleted_at IS NULL`,
            [memberId]
        );
        return result?.total || 0;
    }

    async getOwedByMember(memberId: string, currency?: string): Promise<number> {
        const result = await this.executeSingle<{ total: number | null }>(
            `SELECT COALESCE(SUM(${shownAmountSql(currency)}), 0) as total
             FROM transactions
             WHERE member_id = ?
             AND type = 'EXPENSE'
             AND status = 'pending_reimbursement'
             AND deleted_at IS NULL`,
            [memberId]
        );
        return result?.total || 0;
    }

    /** The pot's live transactions summed by payer, type and status (for member balances). */
    async getTotalsByPayer(accountId: string, currency?: string): Promise<PayerTotal[]> {
        return this.executeQuery<PayerTotal>(
            `SELECT member_id, type, status, SUM(${shownAmountSql(currency)}) AS total
             FROM transactions
             WHERE account_id = ? AND deleted_at IS NULL
             GROUP BY member_id, type, status`,
            [accountId]
        );
    }

    // TODO: Optimize this method - currently fetches all transactions to calculate stats
    // Consider adding indexes or caching for better performance at scale
    async getPotLevelStats(accountId: string, currency?: string): Promise<{
        totalSpent: number;
        totalFunded: number;
        firstTransactionDate: string | null;
        lastTransactionDate: string | null;
    }> {
        const amount = shownAmountSql(currency);
        const totals = await this.executeSingle<{ spent: number | null; funded: number | null }>(
            `SELECT
                COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN ${amount} ELSE 0 END), 0) as spent,
                COALESCE(SUM(CASE WHEN type = 'DEPOSIT' THEN ${amount} ELSE 0 END), 0) as funded
             FROM transactions
             WHERE account_id = ?
             AND deleted_at IS NULL`,
            [accountId]
        );

        const dateRange = await this.executeSingle<{ min_date: string | null; max_date: string | null }>(
            `SELECT MIN(date) as min_date, MAX(date) as max_date
             FROM transactions
             WHERE account_id = ?
             AND deleted_at IS NULL`,
            [accountId]
        );

        return {
            totalSpent: totals?.spent || 0,
            totalFunded: totals?.funded || 0,
            firstTransactionDate: dateRange?.min_date || null,
            lastTransactionDate: dateRange?.max_date || null,
        };
    }
}
