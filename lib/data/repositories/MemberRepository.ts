import { BaseRepository } from "./BaseRepository";
import { Member } from "../types";

/**
 * The table's columns, plus `position`: how many people were added to the pot
 * before this one. Removed people count, so removing someone changes nobody's.
 */
const MEMBER = `members.*, (
    SELECT COUNT(*) FROM members AS earlier
    WHERE earlier.account_id = members.account_id AND earlier.is_kitty = 0
      AND (earlier.created_at < members.created_at
        OR (earlier.created_at = members.created_at AND earlier.id < members.id))
) AS position`;

export class MemberRepository extends BaseRepository {

    async getAllByAccount(accountId: string): Promise<Member[]> {
        return this.executeQuery<Member>(
            `SELECT ${MEMBER} FROM members WHERE account_id = ? AND deleted_at IS NULL ORDER BY name ASC`,
            [accountId]
        );
    }

    /** Every member of the pot, removed ones too: their entries stay in the pot. */
    async getAllByAccountIncludingRemoved(accountId: string): Promise<Member[]> {
        return this.executeQuery<Member>(
            `SELECT ${MEMBER} FROM members WHERE account_id = ? ORDER BY name ASC`,
            [accountId]
        );
    }

    async getHumanMembersByAccount(accountId: string): Promise<Member[]> {
        return this.executeQuery<Member>(
            `SELECT ${MEMBER} FROM members WHERE account_id = ? AND is_kitty = 0 AND deleted_at IS NULL ORDER BY name ASC`,
            [accountId]
        );
    }

    /** How many people each pot has, by pot id: without The Pot itself and without removed people. */
    async countPeopleByPot(): Promise<Map<string, number>> {
        const rows = await this.executeQuery<{ account_id: string; count: number }>(
            `SELECT account_id, COUNT(*) AS count FROM members WHERE is_kitty = 0 AND deleted_at IS NULL GROUP BY account_id`
        );
        return new Map(rows.map((row) => [row.account_id, row.count]));
    }

    async getKittyMember(accountId: string): Promise<Member | null> {
        return this.executeSingle<Member>(
            `SELECT ${MEMBER} FROM members WHERE account_id = ? AND is_kitty = 1 AND deleted_at IS NULL`,
            [accountId]
        );
    }

    async getById(id: string): Promise<Member | null> {
        return this.executeSingle<Member>(
            `SELECT ${MEMBER} FROM members WHERE id = ?`,
            [id]
        );
    }

    /** The `position` the next person added to the pot will get. */
    async getNextPosition(accountId: string): Promise<number> {
        const row = await this.executeSingle<{ count: number }>(
            `SELECT COUNT(*) AS count FROM members WHERE account_id = ? AND is_kitty = 0`,
            [accountId]
        );
        return row?.count ?? 0;
    }

    async create(member: Omit<Member, 'position'>): Promise<void> {
        await this.executeNonQuery(
            `INSERT INTO members (id, account_id, name, role, is_kitty, avatar_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [member.id, member.account_id, member.name, member.role, member.is_kitty ? 1 : 0, member.avatar_url, member.created_at, member.updated_at]
        );
    }

    async update(id: string, changes: Partial<Member>): Promise<void> {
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
            `UPDATE members SET ${fields}, updated_at = ? WHERE id = ?`,
            [...values, now, id]
        );
    }

    async softDelete(id: string): Promise<void> {
        const now = new Date().toISOString();
        await this.executeNonQuery(
            `UPDATE members SET deleted_at = ?, updated_at = ? WHERE id = ?`,
            [now, now, id]
        );
    }
}
