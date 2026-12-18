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
import { act, renderHook, waitFor } from '@testing-library/react';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, usePlatform, silenceAppLogs } from './helpers/app-start';
import { snapshot, findWrongBalances, type Snapshot } from './helpers/snapshot';
import { ChangeSetProvider, useChangeSet } from '@/lib/data/contexts/ChangeSetContext';
import { ChangeSetRepository } from '@/lib/data/repositories/ChangeSetRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import { handleToolCall } from '@/lib/ai/transformation';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));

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

/** The Agent tab: its ChangeSet context, the AI's tool calls, and its approve/reject buttons. */
function renderAgent() {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(ChangeSetProvider, null, children);
    const { result } = renderHook(() => useChangeSet(), { wrapper });
    // Like AgentTab's changeSetContextRef: always the latest context value.
    const changeSetActions = {
        addChangeRequest: (...args: Parameters<typeof result.current.addChangeRequest>) => result.current.addChangeRequest(...args),
        removeChangeRequest: (key: string) => result.current.removeChangeRequest(key),
        transitionToPendingApproval: (...args: Parameters<typeof result.current.transitionToPendingApproval>) => result.current.transitionToPendingApproval(...args),
        clearBuffer: () => result.current.clearBuffer(),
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
