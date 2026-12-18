/**
 * The ledger stores what the user enters and the balance always matches it.
 *
 * Runs the repositories the screens use against a real SQLite database with
 * the app's schema, so the balance triggers and constraints are the real ones.
 */
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { findWrongBalances } from './helpers/snapshot';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { CategoryRepository } from '@/lib/data/repositories/CategoryRepository';
import { createPot } from '@/lib/data/actions/createPot';
import type { Transaction } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));

let db: NodeSQLiteConnection;
let transactions: TransactionRepository;
let accounts: AccountRepository;
let potId: string;
let kittyId: string;
let humanId: string;
let categoryId: string;
let counter = 0;

beforeEach(async () => {
    silenceAppLogs();
    usePlatform('android');
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    transactions = new TransactionRepository(db.asPlugin);
    accounts = new AccountRepository(db.asPlugin);
    const pot = (await accounts.getAll())[0];
    potId = pot.id;
    kittyId = (await new MemberRepository(db.asPlugin).getKittyMember(potId))!.id;
    humanId = 'member-sam';
    await new MemberRepository(db.asPlugin).create({
        id: humanId, account_id: potId, name: 'Sam', role: 'member', is_kitty: 0,
        created_at: '2026-03-01T10:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
    });
    categoryId = (await new CategoryRepository(db.asPlugin).getAllByAccount(potId))[0].id;
});

/** The record the Add Expense screen writes (app/(tabs)/page.tsx, handleAddExpense). */
function expense(amountInCents: number, overrides: Partial<Transaction> = {}): Transaction {
    counter += 1;
    return {
        id: `tx-${counter}`,
        account_id: potId,
        member_id: kittyId,
        category_id: categoryId,
        type: 'EXPENSE',
        amount: amountInCents,
        merchant: 'Corner Store',
        description: 'Corner Store',
        note: 'milk & eggs',
        date: '2026-03-02',
        status: 'completed',
        created_at: '2026-03-02T12:00:00.000Z',
        updated_at: '2026-03-02T12:00:00.000Z',
        ...overrides,
    };
}

async function balance(accountId = potId): Promise<number> {
    return (await accounts.getById(accountId))!.balance;
}

describe('adding an expense', () => {
    it('stores every field the user entered', async () => {
        const entered = expense(1999);

        await transactions.create(entered);

        const stored = await transactions.getById(entered.id);
        expect(stored).toEqual({ ...entered, deleted_at: null });
    });

    it('lowers the pot balance by the amount', async () => {
        await transactions.create(expense(1999));
        await transactions.create(expense(250000));

        expect(await balance()).toBe(-(1999 + 250000));
    });

    it('shows up in the pot\'s transaction list', async () => {
        const entered = expense(4250);

        await transactions.create(entered);

        const listed = await transactions.getAllByAccount(potId);
        expect(listed.map((t) => t.id)).toEqual([entered.id]);
    });

    it('paid by a member is recorded as owed back to them', async () => {
        await transactions.create(expense(3000, { member_id: humanId, status: 'pending_reimbursement' }));

        expect(await transactions.getOwedByMember(humanId)).toBe(3000);
        expect(await balance()).toBe(-3000);
    });
});

describe('the balance stays right', () => {
    it('when a contribution comes in', async () => {
        await transactions.create(expense(1000));
        await transactions.create(expense(50000, { type: 'DEPOSIT', member_id: humanId, category_id: undefined }));

        expect(await balance()).toBe(50000 - 1000);
    });

    it('when an expense amount is edited', async () => {
        const entered = expense(1000);
        await transactions.create(entered);

        await transactions.update(entered.id, { amount: 1250 });

        expect(await balance()).toBe(-1250);
    });

    it('when an expense is deleted, and the record is kept (soft delete)', async () => {
        const kept = expense(1000);
        const removed = expense(700);
        await transactions.create(kept);
        await transactions.create(removed);

        await transactions.softDelete(removed.id);

        expect(await balance()).toBe(-1000);
        expect((await transactions.getAllByAccount(potId)).map((t) => t.id)).toEqual([kept.id]);
        expect((await transactions.getById(removed.id))?.deleted_at).toBeTruthy();
    });

    it('when a reimbursement is marked as paid', async () => {
        const owed = expense(3000, { member_id: humanId, status: 'pending_reimbursement' });
        await transactions.create(owed);

        await transactions.updateStatus(owed.id, 'reimbursed');

        expect(await balance()).toBe(-3000);
        expect(await transactions.getOwedByMember(humanId)).toBe(0);
    });

    it('in each pot separately', async () => {
        const trip = await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'EUR' });
        await transactions.create(expense(1000));
        await transactions.create(expense(2500, { account_id: trip.accountId, member_id: trip.kittyId, category_id: trip.categoryIds[0] }));

        expect(await balance()).toBe(-1000);
        expect(await balance(trip.accountId)).toBe(-2500);
    });

    it('after a long mix of adds, edits and deletes', async () => {
        const ids: string[] = [];
        for (let i = 1; i <= 60; i++) {
            const isDeposit = i % 5 === 0;
            const entered = expense(i * 137, isDeposit ? { type: 'DEPOSIT', member_id: humanId } : {});
            await transactions.create(entered);
            ids.push(entered.id);
            if (i % 7 === 0) await transactions.update(ids[i - 3], { amount: i * 11 });
            if (i % 9 === 0) await transactions.softDelete(ids[i - 5]);
        }

        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });
});
