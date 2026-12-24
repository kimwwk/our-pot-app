/**
 * @jest-environment jsdom
 */
/**
 * The AI never writes to the ledger without the user's approval.
 *
 * The AI API is replaced by scripted tool calls. Each one goes through the
 * same path as in the Agent tab: handleToolCall -> the real ChangeSet context
 * -> a real SQLite database. Approve and reject do what the Agent tab's
 * buttons do (components/features/agent/AgentTab.tsx).
 */
import { createElement, type ReactNode } from 'react';
import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { snapshot, findWrongBalances, type Snapshot } from './helpers/snapshot';
import { ChangeSetProvider, useChangeSet } from '@/lib/data/contexts/ChangeSetContext';
import { ChangeSetRepository } from '@/lib/data/repositories/ChangeSetRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { handleToolCall } from '@/lib/ai/transformation';
import { ChangeSetReviewWidget } from '@/components/features/agent/ChangeSetReviewWidget';
import type { Account } from '@/lib/data/types';
import { getTodayDateString } from '@/lib/utils';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
// The proposal card reads the database and the pot from the app's contexts.
const mockAppContext: { db: unknown; account: Account | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({
    useSQLite: () => ({ db: mockAppContext.db, isInitialized: true, error: null }),
}));
jest.mock('@/lib/data/contexts/AccountContext', () => ({
    useAccount: () => ({ account: mockAppContext.account }),
}));

const LEDGER = ['accounts', 'members', 'categories', 'transactions'];

let db: NodeSQLiteConnection;
let potId: string;
let kittyId: string;
let groceriesId: string;
let ledgerBefore: Snapshot;

beforeEach(async () => {
    silenceAppLogs();
    usePlatform('android');
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    kittyId = (await db.query('SELECT id FROM members WHERE is_kitty = 1')).values[0].id as string;
    groceriesId = (await db.query(`SELECT id FROM categories WHERE name = 'Groceries'`)).values[0].id as string;
    const transactions = new TransactionRepository(db.asPlugin);
    for (const [id, amount] of [['tx-rent', 150000], ['tx-coffee', 450]] as const) {
        await transactions.create({
            id, account_id: potId, member_id: kittyId, category_id: groceriesId, type: 'EXPENSE', amount,
            merchant: id, description: id, date: '2026-03-01', status: 'completed',
            created_at: '2026-03-01T10:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
        });
    }
    ledgerBefore = await snapshot(db.asPlugin, LEDGER);
});

/**
 * The Agent tab: its ChangeSet context, the AI's tool calls, and its approve/reject buttons.
 * With showCard, the proposal card the user reviews is on screen too.
 */
function renderAgent({ showCard = false } = {}) {
    const card = showCard
        ? createElement(ChangeSetReviewWidget, { onApprove() {}, onReject() {}, onDiscard() {}, onModifyRequest() {} })
        : null;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(ChangeSetProvider, null, children, card);
    const { result } = renderHook(() => useChangeSet(), { wrapper });
    // Like AgentTab's changeSetContextRef: always the latest context value.
    const changeSetActions = {
        addChangeRequest: (...args: Parameters<typeof result.current.addChangeRequest>) => result.current.addChangeRequest(...args),
        removeChangeRequest: (key: string) => result.current.removeChangeRequest(key),
        transitionToPendingApproval: (...args: Parameters<typeof result.current.transitionToPendingApproval>) => result.current.transitionToPendingApproval(...args),
        resetChangeSet: () => result.current.resetChangeSet(),
        getBufferAsArray: () => result.current.getBufferAsArray(),
    };

    return {
        context: () => result.current,
        /** The AI calls a tool, as AgentTab's onToolCall does. */
        async aiCalls(toolName: string, input: Record<string, unknown>) {
            let outcome: Awaited<ReturnType<typeof handleToolCall>> | undefined;
            await act(async () => {
                outcome = await handleToolCall(toolName, input, { db: db.asPlugin, accountId: potId, changeSetActions });
            });
            return outcome!;
        },
        /**
         * Several tool calls of one AI step. AgentTab reads the context when a tool
         * call starts, and React may not render between two calls of one step, so
         * every call here gets the context as it was when the step began.
         */
        async aiCallsInOneStep(calls: [string, Record<string, unknown>][]) {
            const { addChangeRequest, removeChangeRequest, transitionToPendingApproval, resetChangeSet, getBufferAsArray } = result.current;
            const stepActions = { addChangeRequest, removeChangeRequest, transitionToPendingApproval, resetChangeSet, getBufferAsArray };
            const outcomes: Awaited<ReturnType<typeof handleToolCall>>[] = [];
            await act(async () => {
                for (const [toolName, input] of calls) {
                    outcomes.push(await handleToolCall(toolName, input, { db: db.asPlugin, accountId: potId, changeSetActions: stepActions }));
                }
            });
            return outcomes;
        },
        /** The Approve button (AgentTab.handleApprove). */
        async approve() {
            const id = result.current.currentChangeSetId;
            if (!id) throw new Error('No changeset is waiting for review');
            const applied = await new ChangeSetRepository(db.asPlugin).applyChangeSet(id);
            act(() => (applied.success ? result.current.transitionToApproved() : result.current.transitionToExecutionFailed(applied.error)));
            return applied;
        },
        /** The Discard button (AgentTab.handleDiscard). */
        discard() {
            act(() => result.current.transitionToRejected());
        },
        /** "Request changes" with feedback (AgentTab.handleReject). */
        requestChanges() {
            act(() => result.current.transitionToBuilding());
        },
    };
}

async function addMember(id: string, name: string, accountId = potId) {
    await new MemberRepository(db.asPlugin).create({
        id, account_id: accountId, name, role: 'member', is_kitty: 0,
        created_at: '2026-03-01T10:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
    });
}

/** Member ids the AI may not name as a payer. */
const NOT_PAYERS = {
    'not a member': 'member-nobody',
    'a deleted member': 'member-gone',
    "another pot's member": 'member-elsewhere',
};

async function addNotPayers() {
    await addMember('member-gone', 'Gone');
    await new MemberRepository(db.asPlugin).softDelete('member-gone');
    await new AccountRepository(db.asPlugin).create({
        id: 'pot-other', name: 'Other', emoji: '🏠', currency: 'GBP', balance: 0,
        created_at: '2026-03-01T10:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
    });
    await addMember('member-elsewhere', 'Elsewhere', 'pot-other');
}

async function ledgerNow() {
    return snapshot(db.asPlugin, LEDGER);
}

async function storedProposal(id: string) {
    const changesets = await db.query('SELECT * FROM changesets WHERE id = ?', [id]);
    const requests = await db.query('SELECT * FROM change_requests WHERE changeset_id = ? ORDER BY execution_order', [id]);
    return { changeset: changesets.values[0], requests: requests.values };
}

async function proposeGroceriesAndFixes(agent: ReturnType<typeof renderAgent>) {
    await agent.aiCalls('getCategories', {});
    await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 45.5, merchant: 'Loblaws', description: 'Groceries', categoryId: groceriesId, date: '2026-03-02' });
    await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 12, merchant: 'Beer Store', description: 'Beer', categoryId: groceriesId, date: '2026-03-02' });
    await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
    await agent.aiCalls('deleteTransactionChangeRequest', { transactionId: 'tx-coffee' });
    await agent.aiCalls('createCategoryChangeRequest', { name: 'Kids', icon: '🧸' });
    return agent.aiCalls('confirmChangeSet', { title: 'Groceries and fixes' });
}

describe('an AI proposal', () => {
    it('writes nothing to the ledger while it is being built and reviewed', async () => {
        const agent = renderAgent();

        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 45.5, description: 'Groceries', categoryId: groceriesId });
        expect(await ledgerNow()).toEqual(ledgerBefore);
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
        expect(await ledgerNow()).toEqual(ledgerBefore);
        await agent.aiCalls('deleteTransactionChangeRequest', { transactionId: 'tx-coffee' });
        expect(await ledgerNow()).toEqual(ledgerBefore);
        await agent.aiCalls('createCategoryChangeRequest', { name: 'Kids' });
        expect(await ledgerNow()).toEqual(ledgerBefore);

        const confirmed = await agent.aiCalls('confirmChangeSet', { title: 'Groceries and fixes' });

        expect(confirmed).toEqual({ type: 'pause' });
        expect(agent.context().status).toBe('pending_approval');
        expect(await ledgerNow()).toEqual(ledgerBefore);
        const { changeset, requests } = await storedProposal(agent.context().currentChangeSetId!);
        expect(changeset.status).toBe('pending_approval');
        expect(requests.map((r) => `${r.operation_type} ${r.entity_type}`)).toEqual([
            'create transaction', 'update transaction', 'delete transaction', 'create category',
        ]);
    });

    it('is applied exactly as proposed when the user approves', async () => {
        const agent = renderAgent();
        await proposeGroceriesAndFixes(agent);
        const changesetId = agent.context().currentChangeSetId!;

        const applied = await agent.approve();

        expect(applied).toEqual({ success: true });
        const live = await db.query(`SELECT merchant, amount, member_id, category_id, date FROM transactions WHERE deleted_at IS NULL ORDER BY merchant`);
        expect(live.values).toEqual([
            { merchant: 'Beer Store', amount: 1200, member_id: kittyId, category_id: groceriesId, date: '2026-03-02' },
            { merchant: 'Loblaws', amount: 4550, member_id: kittyId, category_id: groceriesId, date: '2026-03-02' },
            { merchant: 'tx-rent', amount: 160000, member_id: kittyId, category_id: groceriesId, date: '2026-03-01' },
        ]);
        expect((await db.query(`SELECT deleted_at FROM transactions WHERE id = 'tx-coffee'`)).values[0].deleted_at).toBeTruthy();
        expect((await db.query(`SELECT icon FROM categories WHERE name = 'Kids'`)).values).toEqual([{ icon: '🧸' }]);
        expect((await db.query('SELECT balance FROM accounts')).values[0].balance).toBe(-(1200 + 4550 + 160000));
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
        const { changeset } = await storedProposal(changesetId);
        expect(changeset.status).toBe('approved');
        expect(changeset.reviewed_at).toBeTruthy();
    });

    it('leaves the ledger unchanged and is kept when the user discards it', async () => {
        const agent = renderAgent();
        await proposeGroceriesAndFixes(agent);
        const changesetId = agent.context().currentChangeSetId!;
        const proposal = await storedProposal(changesetId);

        agent.discard();

        await waitFor(() => expect(agent.context().status).toBe('idle'), { timeout: 3000 });
        expect(await ledgerNow()).toEqual(ledgerBefore);
        expect(await storedProposal(changesetId)).toEqual(proposal);
    });

    it('when the user asks for changes, keeps the first proposal and applies only the revised one', async () => {
        const agent = renderAgent();
        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 45, description: 'Groceries', categoryId: groceriesId });
        await agent.aiCalls('confirmChangeSet', { title: 'Groceries' });
        const firstId = agent.context().currentChangeSetId!;
        const firstProposal = await storedProposal(firstId);

        agent.requestChanges();
        expect(await ledgerNow()).toEqual(ledgerBefore);
        await agent.aiCalls('resetChangeSet', {});
        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 54, description: 'Groceries', categoryId: groceriesId });
        await agent.aiCalls('confirmChangeSet', { title: 'Groceries (corrected)' });
        const secondId = agent.context().currentChangeSetId!;
        expect(secondId).not.toBe(firstId);
        expect(await ledgerNow()).toEqual(ledgerBefore);

        await agent.approve();

        const added = await db.query(`SELECT amount FROM transactions WHERE description = 'Groceries'`);
        expect(added.values).toEqual([{ amount: 5400 }]);
        expect(await storedProposal(firstId)).toEqual(firstProposal);
    });

    it('can put an expense in a category proposed in the same changeset', async () => {
        const agent = renderAgent();
        const kids = await agent.aiCalls('createCategoryChangeRequest', { name: 'Kids', icon: '🧸' });
        const kidsDraftId = (kids as { output: { entityId: string } }).output.entityId;
        await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 12, merchant: 'Toy Shop', description: 'Blocks', categoryId: kidsDraftId, date: '2026-03-02',
        });
        await agent.aiCalls('confirmChangeSet', { title: 'Toys' });

        expect(await agent.approve()).toEqual({ success: true });

        const [kidsRow] = (await db.query(`SELECT id FROM categories WHERE name = 'Kids'`)).values;
        expect(kidsRow.id).toBe(kidsDraftId.replace(/^temp-/, ''));
        expect((await db.query(`SELECT category_id, amount FROM transactions WHERE merchant = 'Toy Shop'`)).values)
            .toEqual([{ category_id: kidsRow.id, amount: 1200 }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('can move a drafted expense into a category proposed after it ("put it in a new category")', async () => {
        const agent = renderAgent();
        const lunch = await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: groceriesId, date: '2026-03-02',
        });
        const lunchDraftId = (lunch as { output: { entityId: string } }).output.entityId;
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        agent.requestChanges();

        const eatingOut = await agent.aiCalls('createCategoryChangeRequest', { name: 'Eating out' });
        const eatingOutDraftId = (eatingOut as { output: { entityId: string } }).output.entityId;
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: lunchDraftId, categoryId: eatingOutDraftId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch, eating out' });

        expect(await agent.approve()).toEqual({ success: true });
        const [category] = (await db.query(`SELECT id FROM categories WHERE name = 'Eating out'`)).values;
        expect((await db.query(`SELECT category_id FROM transactions WHERE merchant = 'Noodle Bar'`)).values).toEqual([{ category_id: category.id }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('can move an expense already in the ledger into a category proposed after its first change', async () => {
        const agent = renderAgent();
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
        const home = await agent.aiCalls('createCategoryChangeRequest', { name: 'Home' });
        const homeDraftId = (home as { output: { entityId: string } }).output.entityId;
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', categoryId: homeDraftId });
        await agent.aiCalls('confirmChangeSet', { title: 'Rent' });

        expect(await agent.approve()).toEqual({ success: true });
        const [category] = (await db.query(`SELECT id FROM categories WHERE name = 'Home'`)).values;
        expect((await db.query(`SELECT category_id, amount FROM transactions WHERE id = 'tx-rent'`)).values)
            .toEqual([{ category_id: category.id, amount: 160000 }]);
    });

    it('takes an empty date on a new expense as today, like no date', async () => {
        const agent = renderAgent();

        const outcome = await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 4, description: 'Milk', categoryId: groceriesId, date: '' });

        expect(outcome.type).toBe('success');
        expect((outcome as { output: { enrichedToolInput: { date: string } } }).output.enrichedToolInput.date).toBe(getTodayDateString());
    });

    it('is applied at most once', async () => {
        const agent = renderAgent();
        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 45, description: 'Groceries', categoryId: groceriesId });
        await agent.aiCalls('confirmChangeSet', { title: 'Groceries' });
        const changesetId = agent.context().currentChangeSetId!;
        await agent.approve();
        const ledgerAfterApproval = await ledgerNow();

        const second = await new ChangeSetRepository(db.asPlugin).applyChangeSet(changesetId);

        expect(second.success).toBe(false);
        expect(await ledgerNow()).toEqual(ledgerAfterApproval);
    });

    it('is saved once and stays approved when two saves of it run at the same time', async () => {
        const agent = renderAgent();
        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 45, description: 'Groceries', categoryId: groceriesId });
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
        await agent.aiCalls('confirmChangeSet', { title: 'Groceries' });
        const changesetId = agent.context().currentChangeSetId!;
        const repo = new ChangeSetRepository(db.asPlugin);

        const outcomes = await Promise.all([repo.applyChangeSet(changesetId), repo.applyChangeSet(changesetId)]);

        expect(outcomes.map((o) => o.success).sort()).toEqual([false, true]);
        expect((await db.query(`SELECT amount FROM transactions WHERE description = 'Groceries'`)).values).toEqual([{ amount: 4500 }]);
        expect((await storedProposal(changesetId)).changeset.status).toBe('approved');
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('is kept with what the user decided when they reject it, and a rejection never replaces an approval', async () => {
        const agent = renderAgent();
        const repo = new ChangeSetRepository(db.asPlugin);
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
        await agent.aiCalls('confirmChangeSet', { title: 'Rent' });
        const changesetId = agent.context().currentChangeSetId!;
        const before = await storedProposal(changesetId);

        await repo.reject(changesetId, 'It was 1650');

        const { changeset, ...changes } = await storedProposal(changesetId);
        expect(changeset).toEqual({ ...before.changeset, status: 'rejected', rejection_reason: 'It was 1650', reviewed_at: expect.any(String) });
        expect({ changeset: before.changeset, ...changes }).toEqual(before);
        expect((await repo.applyChangeSet(changesetId)).success).toBe(false);
        expect(await ledgerNow()).toEqual(ledgerBefore);

        await db.run(`UPDATE changesets SET status = 'approved' WHERE id = ?`, [changesetId]);
        await repo.reject(changesetId);
        expect((await storedProposal(changesetId)).changeset).toMatchObject({ status: 'approved', rejection_reason: 'It was 1650' });
    });

    it('changes nothing at all if one of its changes fails', async () => {
        // Second change collides with an existing transaction id, so the batch fails part-way.
        const repo = new ChangeSetRepository(db.asPlugin);
        const newExpense = (id: string) => JSON.stringify({
            id, account_id: potId, member_id: kittyId, category_id: groceriesId, type: 'EXPENSE', amount: 999,
            description: 'Snacks', date: '2026-03-02', created_at: '2026-03-02T10:00:00.000Z', updated_at: '2026-03-02T10:00:00.000Z',
        });
        await repo.create(
            { id: 'cs-broken', status: 'pending_approval', source: 'ai', title: 'Broken', proposed_at: '2026-03-02T10:00:00.000Z' },
            [
                { id: 'cr-1', changeset_id: 'cs-broken', operation_type: 'create', entity_type: 'transaction', entity_id: 'temp-1', proposed_data: newExpense('temp-1'), execution_order: 0, created_at: '2026-03-02T10:00:00.000Z' },
                { id: 'cr-2', changeset_id: 'cs-broken', operation_type: 'create', entity_type: 'transaction', entity_id: 'tx-rent', proposed_data: newExpense('tx-rent'), execution_order: 1, created_at: '2026-03-02T10:00:00.000Z' },
            ]
        );
        jest.spyOn(console, 'error').mockImplementation(() => {});

        const applied = await repo.applyChangeSet('cs-broken');

        expect(applied.success).toBe(false);
        expect(await ledgerNow()).toEqual(ledgerBefore);
        expect((await storedProposal('cs-broken')).changeset.status).toBe('execution_failed');
    });
});

describe('an AI expense paid by a member', () => {
    const kenId = 'member-ken';

    beforeEach(async () => {
        await addMember(kenId, 'Ken');
    });

    async function approveLunch(agent: ReturnType<typeof renderAgent>, payer: Record<string, string>) {
        await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: groceriesId, date: '2026-03-02', ...payer,
        });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        expect(await agent.approve()).toEqual({ success: true });
        return (await db.query(`SELECT id, status, member_id FROM transactions WHERE description = 'Lunch'`)).values[0];
    }

    async function potBalance() {
        return (await new AccountRepository(db.asPlugin).getById(potId))!.balance;
    }

    it('is owed back to that member once approved, like the same expense entered by hand', async () => {
        const transactions = new TransactionRepository(db.asPlugin);
        const balanceBefore = await potBalance();

        const lunch = await approveLunch(renderAgent(), { memberId: kenId });

        expect(lunch).toEqual({ id: expect.any(String), status: 'pending_reimbursement', member_id: kenId });
        expect(await transactions.getOwedByMember(kenId)).toBe(2500);
        expect((await transactions.getPendingReimbursementsByMember(kenId)).map((t) => t.id)).toEqual([lunch.id]);
        expect(await potBalance()).toBe(balanceBefore - 2500);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);

        // Reimburse (MemberDetailSheet.handleReimburse) settles it.
        await transactions.updateStatus(lunch.id as string, 'reimbursed');
        expect(await transactions.getOwedByMember(kenId)).toBe(0);
    });

    it('paid from the pot stays completed and is owed to nobody', async () => {
        const transactions = new TransactionRepository(db.asPlugin);

        const lunch = await approveLunch(renderAgent(), {});

        expect(lunch).toEqual({ id: expect.any(String), status: 'completed', member_id: kittyId });
        expect(await transactions.getOwedByMember(kittyId)).toBe(0);
        expect(await transactions.getOwedByMember(kenId)).toBe(0);
    });

    it('stays owed when it is edited by the AI or by hand', async () => {
        const transactions = new TransactionRepository(db.asPlugin);
        const agent = renderAgent();
        const lunch = await approveLunch(agent, { memberId: kenId });
        await waitFor(() => expect(agent.context().status).toBe('idle'), { timeout: 3000 });

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: lunch.id, amount: 30, description: 'Lunch for two' });
        await agent.aiCalls('confirmChangeSet', { title: 'Fix lunch' });
        expect(await agent.approve()).toEqual({ success: true });

        expect((await transactions.getById(lunch.id as string))!.status).toBe('pending_reimbursement');
        expect(await transactions.getOwedByMember(kenId)).toBe(3000);

        // The fields EditExpenseSheet.handleUpdate saves.
        await transactions.update(lunch.id as string, {
            member_id: kenId, category_id: groceriesId, type: 'EXPENSE', amount: 3200, description: 'Lunch for two', date: '2026-03-02',
        });

        expect((await transactions.getById(lunch.id as string))!.status).toBe('pending_reimbursement');
        expect(await transactions.getOwedByMember(kenId)).toBe(3200);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('is described on the proposal card as paid by the member, with the pot reimbursing', async () => {
        mockAppContext.db = db.asPlugin;
        mockAppContext.account = await new AccountRepository(db.asPlugin).getById(potId);
        const agent = renderAgent({ showCard: true });
        const ledgerWithKen = await ledgerNow();

        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 25, description: 'Lunch', categoryId: groceriesId, memberId: kenId });
        await agent.aiCalls('createTransactionChangeRequest', { type: 'EXPENSE', amount: 8, description: 'Milk', categoryId: groceriesId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch and milk' });

        expect(await screen.findByText('Paid by Ken · Pot will reimburse')).toBeTruthy();
        expect(screen.getAllByText(/^Paid by/).map((line) => line.textContent))
            .toEqual(['Paid by Ken · Pot will reimburse', 'Paid by The Pot']);
        expect(await ledgerNow()).toEqual(ledgerWithKen);
    });

    it('can name the pot itself as the payer, and then stays completed', async () => {
        const lunch = await approveLunch(renderAgent(), { memberId: kittyId });

        expect(lunch).toEqual({ id: expect.any(String), status: 'completed', member_id: kittyId });
    });

    it.each(Object.entries(NOT_PAYERS))('is refused when the payer is %s', async (_, memberId) => {
        await addNotPayers();
        const agent = renderAgent();

        const outcome = await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 25, description: 'Lunch', categoryId: groceriesId, memberId,
        });

        expect(outcome.type).toBe('error');
        expect(agent.context().getBufferAsArray()).toEqual([]);
    });
});

describe('changing an AI expense before it is approved', () => {
    const kenId = 'member-ken';

    beforeEach(async () => {
        await addMember(kenId, 'Ken');
    });

    /** The AI proposes lunch paid from the pot; returns the id it was told to use for changes. */
    async function draftLunch(agent: ReturnType<typeof renderAgent>) {
        const outcome = await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: groceriesId, date: '2026-03-02',
        });
        if (outcome.type !== 'success') throw new Error('the draft was refused');
        return (outcome.output as { entityId: string }).entityId;
    }

    async function lunchRows() {
        return (await db.query(`SELECT member_id, amount, description, status FROM transactions WHERE merchant = 'Noodle Bar'`)).values;
    }

    it('"actually Ken paid": approved, it is one expense paid by Ken and owed to him', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        agent.requestChanges();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch, paid by Ken' });
        expect(await agent.approve()).toEqual({ success: true });

        expect(changed.type).toBe('success');
        expect(await lunchRows()).toEqual([{ member_id: kenId, amount: 2500, description: 'Lunch', status: 'pending_reimbursement' }]);
        expect(await new TransactionRepository(db.asPlugin).getOwedByMember(kenId)).toBe(2500);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('stays a single new expense in the proposal, with every change in it', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, amount: 31.5, description: 'Lunch for two', memberId: kenId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch for two' });

        const { requests } = await storedProposal(agent.context().currentChangeSetId!);
        expect(requests.map((r) => `${r.operation_type} ${r.entity_type}`)).toEqual(['create transaction']);
        expect(JSON.parse(requests[0].proposed_data as string)).toMatchObject({
            merchant: 'Noodle Bar', description: 'Lunch for two', amount: 3150, member_id: kenId, status: 'pending_reimbursement',
        });
        expect(await agent.approve()).toEqual({ success: true });
        expect(await lunchRows()).toEqual([{ member_id: kenId, amount: 3150, description: 'Lunch for two', status: 'pending_reimbursement' }]);
    });

    it('keeps an earlier change when a later call changes something else', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, amount: 30 });
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        await agent.approve();

        expect(await lunchRows()).toEqual([{ member_id: kenId, amount: 3000, description: 'Lunch', status: 'pending_reimbursement' }]);
    });

    it('keeps both changes when they come in one AI step', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);

        await agent.aiCallsInOneStep([
            ['updateTransactionChangeRequest', { transactionId: draftId, amount: 30 }],
            ['updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId }],
        ]);
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        await agent.approve();

        expect(await lunchRows()).toEqual([{ member_id: kenId, amount: 3000, description: 'Lunch', status: 'pending_reimbursement' }]);
    });

    it('changed and then removed, writes nothing', async () => {
        const ledger = await ledgerNow();
        const agent = renderAgent();
        const draftId = await draftLunch(agent);

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, amount: 30 });
        await agent.aiCalls('deleteTransactionChangeRequest', { transactionId: draftId });

        expect(agent.context().getBufferAsArray()).toEqual([]);
        expect((await agent.aiCalls('confirmChangeSet', { title: 'Lunch' })).type).toBe('error');
        expect(await ledgerNow()).toEqual(ledger);
    });

    it('moved back to the pot, it is completed again', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kittyId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        await agent.approve();

        expect(await lunchRows()).toEqual([{ member_id: kittyId, amount: 2500, description: 'Lunch', status: 'completed' }]);
    });

    it('shows the new payer on the proposal card', async () => {
        mockAppContext.db = db.asPlugin;
        mockAppContext.account = await new AccountRepository(db.asPlugin).getById(potId);
        const agent = renderAgent({ showCard: true });
        const draftId = await draftLunch(agent);

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });

        expect(await screen.findByText('Paid by Ken · Pot will reimburse')).toBeTruthy();
    });

    it('is refused for an id that is not in the proposal, and the proposal is unchanged', async () => {
        const agent = renderAgent();
        await draftLunch(agent);
        const before = agent.context().getBufferAsArray();

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'temp-not-proposed', memberId: kenId });

        expect(outcome.type).toBe('error');
        expect(agent.context().getBufferAsArray()).toEqual(before);
    });

    it.each(Object.entries(NOT_PAYERS))('is refused when the new payer is %s', async (_, memberId) => {
        await addNotPayers();
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        const before = agent.context().getBufferAsArray();

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId });

        expect(outcome.type).toBe('error');
        expect(agent.context().getBufferAsArray()).toEqual(before);
    });
});

const lunchExpense = () => ({ type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: groceriesId, date: '2026-03-02' });
const coffeeExpense = () => ({ type: 'EXPENSE', amount: 4, merchant: 'Cafe', description: 'Coffee', categoryId: groceriesId, date: '2026-03-02' });

/** What the saved proposal will write, row by row. */
async function savedRows(agent: ReturnType<typeof renderAgent>) {
    const { requests } = await storedProposal(agent.context().currentChangeSetId!);
    return requests.map((r) => {
        const { description, member_id, status } = JSON.parse(r.proposed_data as string);
        return { description, member_id, status };
    });
}

/** What the card shows, row by row. */
function cardRows(agent: ReturnType<typeof renderAgent>) {
    return agent.context().getBufferAsArray().map(({ proposedData }) => ({
        description: proposedData?.description, member_id: proposedData?.member_id, status: proposedData?.status,
    }));
}

async function writtenRows() {
    return (await db.query(`SELECT description, member_id, status FROM transactions WHERE date = '2026-03-02' ORDER BY amount DESC`)).values;
}

describe('an AI step that ends by asking the user to approve', () => {
    // The card shows the context's buffer; approval writes the proposal saved by
    // confirmChangeSet. They must be the same rows, also when the AI makes its
    // changes and asks for approval in one step, before React renders.
    const kenId = 'member-ken';

    beforeEach(async () => {
        await addMember(kenId, 'Ken');
        mockAppContext.db = db.asPlugin;
        mockAppContext.account = await new AccountRepository(db.asPlugin).getById(potId);
    });

    it('"actually Ken paid", asked in the same step: the card, the proposal and the ledger all have Ken', async () => {
        const agent = renderAgent({ showCard: true });
        const draft = await agent.aiCalls('createTransactionChangeRequest', lunchExpense());
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        agent.requestChanges();

        const [changed, confirmed] = await agent.aiCallsInOneStep([
            ['updateTransactionChangeRequest', { transactionId: (draft as { output: { entityId: string } }).output.entityId, memberId: kenId }],
            ['confirmChangeSet', { title: 'Lunch, paid by Ken' }],
        ]);

        expect([changed.type, confirmed.type]).toEqual(['success', 'pause']);
        const lunchByKen = { description: 'Lunch', member_id: kenId, status: 'pending_reimbursement' };
        expect(await screen.findByText('Paid by Ken · Pot will reimburse')).toBeTruthy();
        expect(cardRows(agent)).toEqual([lunchByKen]);
        expect(await savedRows(agent)).toEqual([lunchByKen]);
        expect(await agent.approve()).toEqual({ success: true });
        expect(await writtenRows()).toEqual([lunchByKen]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('a second expense, asked in the same step: the card, the proposal and the ledger all have both', async () => {
        const agent = renderAgent({ showCard: true });
        await agent.aiCalls('createTransactionChangeRequest', lunchExpense());

        const [created, confirmed] = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', coffeeExpense()],
            ['confirmChangeSet', { title: 'Lunch and a coffee' }],
        ]);

        expect([created.type, confirmed.type]).toEqual(['success', 'pause']);
        const both = [
            { description: 'Lunch', member_id: kittyId, status: 'completed' },
            { description: 'Coffee', member_id: kittyId, status: 'completed' },
        ];
        expect(await screen.findByText('2 changes')).toBeTruthy();
        expect(screen.getByText('Lunch')).toBeTruthy();
        expect(screen.getByText('Coffee')).toBeTruthy();
        expect(cardRows(agent)).toEqual(both);
        expect(await savedRows(agent)).toEqual(both);
        expect(await agent.approve()).toEqual({ success: true });
        expect(await writtenRows()).toEqual(both);
    });

    it('everything in one step, with nothing proposed before: all of it is proposed', async () => {
        const agent = renderAgent();

        const outcomes = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', lunchExpense()],
            ['createTransactionChangeRequest', coffeeExpense()],
            ['confirmChangeSet', { title: 'Lunch and a coffee' }],
        ]);

        expect(outcomes.map((o) => o.type)).toEqual(['success', 'success', 'pause']);
        expect((await savedRows(agent)).map((r) => r.description)).toEqual(['Lunch', 'Coffee']);
        expect(cardRows(agent)).toEqual(await savedRows(agent));
    });

    it('a change after asking, in the same step, is refused: the card and the proposal still match', async () => {
        const agent = renderAgent({ showCard: true });
        const draft = await agent.aiCalls('createTransactionChangeRequest', lunchExpense());
        const draftId = (draft as { output: { entityId: string } }).output.entityId;

        const [confirmed, created, changed, removed] = await agent.aiCallsInOneStep([
            ['confirmChangeSet', { title: 'Lunch for review' }],
            ['createTransactionChangeRequest', coffeeExpense()],
            ['updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId }],
            ['deleteTransactionChangeRequest', { transactionId: draftId }],
        ]);

        expect(confirmed.type).toBe('pause');
        for (const refused of [created, changed, removed]) {
            expect(refused.type).toBe('error');
            expect((refused as { errorText: string }).errorText).toContain("waiting for the user's decision, so nothing was changed");
        }
        const lunchOnly = [{ description: 'Lunch', member_id: kittyId, status: 'completed' }];
        expect(await screen.findByText('Lunch for review')).toBeTruthy();
        expect(cardRows(agent)).toEqual(lunchOnly);
        expect(await savedRows(agent)).toEqual(lunchOnly);
        expect(await agent.approve()).toEqual({ success: true });
        expect(await writtenRows()).toEqual(lunchOnly);
    });

    it('asked twice in one step: the second request is refused and only one proposal is saved', async () => {
        const agent = renderAgent();

        const outcomes = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', lunchExpense()],
            ['confirmChangeSet', { title: 'Lunch' }],
            ['confirmChangeSet', { title: 'Lunch again' }],
        ]);

        expect(outcomes.map((o) => o.type)).toEqual(['success', 'pause', 'error']);
        expect((outcomes[2] as { errorText: string }).errorText).toMatch(/^A proposal is waiting for the user's decision, so nothing was changed/);
        expect((await db.query('SELECT title FROM changesets')).values).toEqual([{ title: 'Lunch' }]);
    });

    it('a reset after asking, in the same step, is refused: the proposal stays on the card for the user to decide', async () => {
        const agent = renderAgent({ showCard: true });
        await agent.aiCalls('createTransactionChangeRequest', lunchExpense());

        const [confirmed, reset] = await agent.aiCallsInOneStep([
            ['confirmChangeSet', { title: 'Lunch for review' }],
            ['resetChangeSet', {}],
        ]);

        expect(confirmed.type).toBe('pause');
        expect(reset.type).toBe('error');
        expect((reset as { errorText: string }).errorText).toMatch(/^A proposal is waiting for the user's decision, so nothing was changed/);
        expect(agent.context().status).toBe('pending_approval');
        const lunchOnly = [{ description: 'Lunch', member_id: kittyId, status: 'completed' }];
        expect(await screen.findByText('Lunch for review')).toBeTruthy();
        expect(cardRows(agent)).toEqual(lunchOnly);
        expect(await savedRows(agent)).toEqual(lunchOnly);
        expect(await agent.approve()).toEqual({ success: true });
        expect(await writtenRows()).toEqual(lunchOnly);
    });

    it('when saving the proposal fails, the AI is told it was not saved, and the next request saves it all', async () => {
        const agent = renderAgent();
        jest.spyOn(ChangeSetRepository.prototype, 'create').mockRejectedValueOnce(new Error('disk full'));
        jest.spyOn(console, 'error').mockImplementation(() => {});

        const [, failed] = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', lunchExpense()],
            ['confirmChangeSet', { title: 'Lunch' }],
        ]);
        expect(failed.type).toBe('error');
        expect((failed as { errorText: string }).errorText).toBe('Failed to persist changeset: disk full');
        expect(agent.context().status).toBe('building');

        const outcomes = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', coffeeExpense()],
            ['confirmChangeSet', { title: 'Lunch and a coffee' }],
        ]);
        expect(outcomes.map((o) => o.type)).toEqual(['success', 'pause']);
        expect((await savedRows(agent)).map((r) => r.description)).toEqual(['Lunch', 'Coffee']);
        jest.restoreAllMocks();
    });
});

describe('the moments after the user decides on an AI proposal', () => {
    // The card stays for a second after approve or discard, then the proposal is
    // cleared. After a failed approval the AI may fix it; half a second later the
    // proposal opens for changes again. These waits use real time.

    afterEach(() => {
        jest.restoreAllMocks();
    });

    async function wait(ms: number) {
        await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
    }

    /** The AI proposes lunch and asks for approval; returns the id it was told to use for changes. */
    async function proposeLunch(agent: ReturnType<typeof renderAgent>) {
        const draft = await agent.aiCalls('createTransactionChangeRequest', lunchExpense());
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        return (draft as { output: { entityId: string } }).output.entityId;
    }

    const DECISIONS = {
        approves: async (agent: ReturnType<typeof renderAgent>) => {
            expect(await agent.approve()).toEqual({ success: true });
        },
        discards: async (agent: ReturnType<typeof renderAgent>) => {
            agent.discard();
        },
    };

    it.each(Object.entries(DECISIONS))('when the user %s, a change or a request for approval in the next second is refused; after it, a new proposal starts empty', async (_, decide) => {
        const agent = renderAgent();
        await proposeLunch(agent);
        await decide(agent);

        const refused = await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', coffeeExpense()],
            ['confirmChangeSet', { title: 'Lunch again' }],
        ]);

        expect(refused.map((o) => [o.type, (o as { errorText?: string }).errorText])).toEqual([
            ['error', 'The last proposal was just approved or discarded, so nothing was changed. Try again.'],
            ['error', 'The last proposal was just approved or discarded, so nothing was changed. Try again.'],
        ]);
        expect((await db.query('SELECT title FROM changesets')).values).toEqual([{ title: 'Lunch' }]);

        await wait(1100);
        expect(agent.context().status).toBe('idle');
        expect(agent.context().getBufferAsArray()).toEqual([]);
        await agent.aiCallsInOneStep([
            ['createTransactionChangeRequest', coffeeExpense()],
            ['confirmChangeSet', { title: 'A coffee' }],
        ]);
        expect((await savedRows(agent)).map((r) => r.description)).toEqual(['Coffee']);
    });

    it.each(Object.entries(DECISIONS))('when the user %s, a reset and a new draft in the next second: the draft is not cleared with the decided proposal', async (_, decide) => {
        const agent = renderAgent();
        await proposeLunch(agent);
        await decide(agent);

        const outcomes = await agent.aiCallsInOneStep([
            ['resetChangeSet', {}],
            ['createTransactionChangeRequest', coffeeExpense()],
        ]);
        await wait(1100);

        expect(outcomes.map((o) => o.type)).toEqual(['success', 'success']);
        expect(agent.context().status).toBe('building');
        expect(cardRows(agent).map((r) => r.description)).toEqual(['Coffee']);
    });

    it('a fix asked for within half a second of a failed approval stays waiting for the user', async () => {
        const agent = renderAgent();
        const draftId = await proposeLunch(agent);
        jest.spyOn(ChangeSetRepository.prototype, 'applyChangeSet')
            .mockResolvedValueOnce({ success: false, error: { type: 'CONSTRAINT', message: 'Lunch could not be written' } });
        expect((await agent.approve()).success).toBe(false);
        expect(agent.context().status).toBe('execution_failed');

        const outcomes = await agent.aiCallsInOneStep([
            ['updateTransactionChangeRequest', { transactionId: draftId, amount: 30 }],
            ['confirmChangeSet', { title: 'Lunch, fixed' }],
        ]);
        await wait(600);

        expect(outcomes.map((o) => o.type)).toEqual(['success', 'pause']);
        expect(agent.context().status).toBe('pending_approval');
        expect(await agent.approve()).toEqual({ success: true });
        expect((await db.query(`SELECT amount FROM transactions WHERE merchant = 'Noodle Bar'`)).values).toEqual([{ amount: 3000 }]);
    });
});

describe('an AI change by the id of a proposal the user has already approved', () => {
    const kenId = 'member-ken';

    beforeEach(async () => {
        await addMember(kenId, 'Ken');
    });

    /** The AI proposes lunch paid from the pot; returns the temp- id it was told to use. */
    async function draftLunch(agent: ReturnType<typeof renderAgent>) {
        const outcome = await agent.aiCalls('createTransactionChangeRequest', {
            type: 'EXPENSE', amount: 25, merchant: 'Noodle Bar', description: 'Lunch', categoryId: groceriesId, date: '2026-03-02',
        });
        if (outcome.type !== 'success') throw new Error('the draft was refused');
        await agent.aiCalls('confirmChangeSet', { title: 'Lunch' });
        return (outcome.output as { entityId: string }).entityId;
    }

    /** The proposal is cleared a moment after the user decides; the AI acts only on their next message. */
    async function nextMessage(agent: ReturnType<typeof renderAgent>) {
        await waitFor(() => expect(agent.context().status).toBe('idle'), { timeout: 3000 });
    }

    async function lunchRows() {
        return (await db.query(`SELECT id, member_id, amount, deleted_at FROM transactions WHERE merchant = 'Noodle Bar'`)).values;
    }

    it('"actually Ken paid" changes the expense that was written, and adds no second one', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        await agent.approve();
        await nextMessage(agent);
        const [lunch] = await lunchRows();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });

        expect(lunch.id).toBe(draftId.replace(/^temp-/, ''));
        expect(changed.type).toBe('success');
        expect((changed as { output: { message: string } }).output.message).toContain(`is now transaction "${lunch.id}" in the ledger`);
        expect((changed as { output: { message: string } }).output.message).toContain('it is not counted as owed to Ken');
        expect(agent.context().getBufferAsArray().map((r) => `${r.operationType} ${r.entityId}`)).toEqual([`update ${lunch.id}`]);
        await agent.aiCalls('confirmChangeSet', { title: 'Ken paid for lunch' });
        expect(await agent.approve()).toEqual({ success: true });
        expect(await lunchRows()).toEqual([{ id: lunch.id, member_id: kenId, amount: 2500, deleted_at: null }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    it('a removal removes the expense that was written, once the user approves it', async () => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        await agent.approve();
        await nextMessage(agent);

        await agent.aiCalls('deleteTransactionChangeRequest', { transactionId: draftId });
        expect((await lunchRows())[0].deleted_at).toBeNull();
        await agent.aiCalls('confirmChangeSet', { title: 'No lunch' });
        await agent.approve();

        expect((await lunchRows()).map((r) => r.deleted_at === null)).toEqual([false]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });

    const LOST = {
        'discarded by the user': async (agent: ReturnType<typeof renderAgent>) => {
            agent.discard();
        },
        'approved before approval kept the id': async (agent: ReturnType<typeof renderAgent>) => {
            await agent.approve();
            await db.execute(`UPDATE transactions SET id = 'tx-old-lunch' WHERE merchant = 'Noodle Bar'`);
        },
        'approved, and the expense is in another pot': async (agent: ReturnType<typeof renderAgent>) => {
            await agent.approve();
            await addNotPayers();
            await db.execute(`UPDATE transactions SET account_id = 'pot-other' WHERE merchant = 'Noodle Bar'`);
        },
        'approved, and the expense was deleted since': async (agent: ReturnType<typeof renderAgent>) => {
            await agent.approve();
            await db.execute(`UPDATE transactions SET deleted_at = '2026-03-03T10:00:00.000Z' WHERE merchant = 'Noodle Bar'`);
        },
    };

    it.each(Object.entries(LOST))('is refused when the proposal was %s, without inviting a second expense', async (_, lose) => {
        const agent = renderAgent();
        const draftId = await draftLunch(agent);
        await lose(agent);
        await nextMessage(agent);
        const ledger = await ledgerNow();

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: draftId, memberId: kenId });

        expect(outcome.type).toBe('error');
        const told = (outcome as { errorText: string }).errorText;
        expect(told).toContain('nothing was changed');
        expect(told).toContain('find it with searchTransactions()');
        expect(told).toContain('ask the user before proposing it again');
        expect(told).not.toMatch(/create it again/i);
        expect(agent.context().getBufferAsArray()).toEqual([]);
        expect(await ledgerNow()).toEqual(ledger);
    });
});

describe('an AI change to an expense already in the ledger', () => {
    it.each(Object.entries(NOT_PAYERS))('is refused when the new payer is %s', async (_, memberId) => {
        await addNotPayers();
        const agent = renderAgent();

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId });

        expect(outcome.type).toBe('error');
        expect(agent.context().getBufferAsArray()).toEqual([]);
    });

    it('"the pot paid": the pot is in getMembers, and naming it makes the pot the payer', async () => {
        await addMember('member-ken', 'Ken');
        await db.execute(`UPDATE transactions SET member_id = 'member-ken' WHERE id = 'tx-rent'`);
        const agent = renderAgent();

        const listed = await agent.aiCalls('getMembers', {});
        const { members } = (listed as { output: { members: { id: string; name: string; isPot: boolean }[] } }).output;
        const pot = members.find((m) => m.isPot);
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: pot!.id });
        await agent.aiCalls('confirmChangeSet', { title: 'The pot paid the rent' });
        await agent.approve();

        expect(members.map((m) => [m.name, m.isPot])).toEqual([['Ken', false], ['The Pot', true]]);
        expect(pot!.id).toBe(kittyId);
        expect((await db.query(`SELECT member_id FROM transactions WHERE id = 'tx-rent'`)).values).toEqual([{ member_id: kittyId }]);
    });

    it('with a made-up id for the pot, is refused and told to use the pot\'s id, not to leave the payer out', async () => {
        const agent = renderAgent();

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'the-pot' });

        expect(outcome.type).toBe('error');
        const told = (outcome as { errorText: string }).errorText;
        expect(told).toContain('use the id of \\"The Pot\\" from getMembers()');
        expect(told).not.toContain('leave memberId out');
        expect(agent.context().getBufferAsArray()).toEqual([]);
    });

    it('keeps its status when the payer changes, as Edit Expense does, and the AI is told Ken is not owed', async () => {
        await addMember('member-ken', 'Ken');
        const agent = renderAgent();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'member-ken' });
        await agent.aiCalls('confirmChangeSet', { title: 'Ken paid the rent' });
        await agent.approve();

        expect((changed as { output: { message: string } }).output.message)
            .toContain('Its status is unchanged, so it is not counted as owed to Ken');
        expect((await db.query(`SELECT member_id, status FROM transactions WHERE id = 'tx-rent'`)).values)
            .toEqual([{ member_id: 'member-ken', status: 'completed' }]);
        expect(await new TransactionRepository(db.asPlugin).getOwedByMember('member-ken')).toBe(0);
    });

    it('still waiting to be reimbursed, is owed to the new payer instead, and the AI is told so', async () => {
        await addMember('member-amy', 'Amy');
        await addMember('member-ken', 'Ken');
        await db.execute(`UPDATE transactions SET member_id = 'member-amy', status = 'pending_reimbursement' WHERE id = 'tx-rent'`);
        const agent = renderAgent();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'member-ken' });
        await agent.aiCalls('confirmChangeSet', { title: 'Ken paid the rent' });
        await agent.approve();

        expect((changed as { output: { message: string } }).output.message)
            .toContain('still waiting to be reimbursed, so once approved the pot owes Ken this amount');
        const transactions = new TransactionRepository(db.asPlugin);
        expect(await transactions.getOwedByMember('member-ken')).toBe(150000);
        expect(await transactions.getOwedByMember('member-amy')).toBe(0);
    });

    it('changed twice in one AI step, keeps both changes', async () => {
        await addMember('member-ken', 'Ken');
        const agent = renderAgent();

        await agent.aiCallsInOneStep([
            ['updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 }],
            ['updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'member-ken' }],
        ]);

        expect(agent.context().getBufferAsArray().map((r) => [r.operationType, r.entityId, r.proposedData?.amount, r.proposedData?.member_id]))
            .toEqual([['update', 'tx-rent', 160000, 'member-ken']]);
    });

    it('proposed for removal, is not changed back by a later update', async () => {
        const agent = renderAgent();
        await agent.aiCalls('deleteTransactionChangeRequest', { transactionId: 'tx-coffee' });

        const outcome = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-coffee', amount: 5 });

        expect(outcome.type).toBe('error');
        expect((outcome as { errorText: string }).errorText).toContain('already proposed for removal');
        expect(agent.context().getBufferAsArray().map((r) => `${r.operationType} ${r.entityId}`)).toEqual(['delete tx-coffee']);
        await agent.aiCalls('confirmChangeSet', { title: 'No coffee' });
        await agent.approve();
        expect((await db.query(`SELECT deleted_at FROM transactions WHERE id = 'tx-coffee'`)).values[0].deleted_at).toBeTruthy();
    });

    it('proposed for removal in the same AI step as an update, stays removed, and the AI is told', async () => {
        const agent = renderAgent();

        const [, updated] = await agent.aiCallsInOneStep([
            ['deleteTransactionChangeRequest', { transactionId: 'tx-coffee' }],
            ['updateTransactionChangeRequest', { transactionId: 'tx-coffee', amount: 5 }],
        ]);

        expect(updated.type).toBe('error');
        expect((updated as { errorText: string }).errorText).toContain('already proposed for removal');
        expect(agent.context().getBufferAsArray().map((r) => `${r.operationType} ${r.entityId}`)).toEqual(['delete tx-coffee']);
    });

    it('a deposit given a new contributor: the AI is not told anything about owing', async () => {
        await addMember('member-amy', 'Amy');
        await new TransactionRepository(db.asPlugin).create({
            id: 'tx-topup', account_id: potId, member_id: kittyId, type: 'DEPOSIT', amount: 5000,
            description: 'Top-up', date: '2026-03-01', status: 'completed',
            created_at: '2026-03-01T10:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
        });
        const agent = renderAgent();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-topup', memberId: 'member-amy' });

        expect(changed.type).toBe('success');
        expect((changed as { output: { message: string } }).output.message).not.toMatch(/owe/);
    });

    it('already reimbursed, given a new payer: the AI is told it was reimbursed, not who is owed', async () => {
        await addMember('member-ken', 'Ken');
        await db.execute(`UPDATE transactions SET status = 'reimbursed' WHERE id = 'tx-rent'`);
        const agent = renderAgent();

        const changed = await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'member-ken' });

        const told = (changed as { output: { message: string } }).output.message;
        expect(told).toContain('it was already reimbursed');
        expect(told).not.toMatch(/owe/);
    });

    it('changed twice in one proposal, keeps both changes', async () => {
        await addMember('member-ken', 'Ken');
        const agent = renderAgent();

        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', amount: 1600 });
        await agent.aiCalls('updateTransactionChangeRequest', { transactionId: 'tx-rent', memberId: 'member-ken' });

        expect(agent.context().getBufferAsArray().map((r) => `${r.operationType} ${r.entityId}`)).toEqual(['update tx-rent']);
        await agent.aiCalls('confirmChangeSet', { title: 'Rent' });
        expect(await agent.approve()).toEqual({ success: true });
        expect((await db.query(`SELECT amount, member_id FROM transactions WHERE id = 'tx-rent'`)).values)
            .toEqual([{ amount: 160000, member_id: 'member-ken' }]);
        expect(await findWrongBalances(db.asPlugin)).toEqual([]);
    });
});
