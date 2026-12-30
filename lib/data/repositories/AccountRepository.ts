import { BaseRepository } from "./BaseRepository";
import { Account } from "../types";
import { shownAmountSql } from "./TransactionRepository";

export class AccountRepository extends BaseRepository {

    async getAll(): Promise<Account[]> {
        const accounts = await this.executeQuery<Account>(
            `SELECT * FROM accounts WHERE deleted_at IS NULL ORDER BY created_at DESC`
        );
        const shown: Account[] = [];
        for (const account of accounts) shown.push(await this.withShownBalance(account));
        return shown;
    }

    async getById(id: string): Promise<Account | null> {
        const account = await this.executeSingle<Account>(
            `SELECT * FROM accounts WHERE id = ?`,
            [id]
        );
        return account && this.withShownBalance(account);
    }

    /**
     * The stored balance adds up the exact amounts. In a yen pot, add what
     * showing each entry in whole yen changes, so the balance is the sum of the
     * entries on screen. The database keeps the exact one.
     */
    private async withShownBalance(account: Account): Promise<Account> {
        const shownAmount = shownAmountSql(account.currency);
        if (shownAmount === "amount") return account;
        const row = await this.executeSingle<{ difference: number }>(
            `SELECT COALESCE(SUM(
                CASE type WHEN 'DEPOSIT' THEN ${shownAmount} - amount WHEN 'EXPENSE' THEN amount - ${shownAmount} END
             ), 0) AS difference
             FROM transactions
             WHERE account_id = ? AND deleted_at IS NULL`,
            [account.id]
        );
        return { ...account, balance: account.balance + (row?.difference ?? 0) };
    }

    async create(account: Account): Promise<void> {
        await this.executeNonQuery(
            `INSERT INTO accounts (id, name, emoji, currency, balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [account.id, account.name, account.emoji, account.currency, account.balance, account.created_at, account.updated_at]
        );
    }

    async update(id: string, changes: Partial<Account>): Promise<void> {
        const fields = Object.keys(changes)
            .filter(key => key !== 'id')
            .map(key => `${key} = ?`)
            .join(', ');

        if (!fields) return;

        const values = Object.keys(changes)
            .filter(key => key !== 'id')
            .map(key => (changes as Record<string, unknown>)[key]);

        // Always update updated_at
        const now = new Date().toISOString();

        await this.executeNonQuery(
            `UPDATE accounts SET ${fields}, updated_at = ? WHERE id = ?`,
            [...values, now, id]
        );
    }

    async softDelete(id: string): Promise<void> {
        const now = new Date().toISOString();
        await this.executeNonQuery(
            `UPDATE accounts SET deleted_at = ?, updated_at = ? WHERE id = ?`,
            [now, now, id]
        );
    }

    // Force recalculate balance from transactions
    async reconcileBalance(id: string): Promise<void> {
        const now = new Date().toISOString();
        await this.executeNonQuery(`
            UPDATE accounts
            SET balance = (
                SELECT COALESCE(SUM(
                    CASE type
                        WHEN 'DEPOSIT' THEN amount
                        WHEN 'EXPENSE' THEN -amount
                    END
                ), 0)
                FROM transactions
                WHERE account_id = ?
                AND deleted_at IS NULL
            ),
            updated_at = ?
            WHERE id = ?
        `, [id, now, id]);
    }
}
