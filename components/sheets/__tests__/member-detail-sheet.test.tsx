/**
 * The sheet that opens when a person is tapped in Manage Members: what they put
 * in, what the pot has to pay back, and their last five entries, on a real
 * SQLite database.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemberDetailSheet } from '../MemberDetailSheet';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import type { Member } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
const mockApp: { db: unknown; account: { id: string; currency: string } | null } = { db: null, account: null };
let mockReload = async () => {};
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account, reloadAccount: () => mockReload() }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let members: Record<string, Member>;

beforeEach(async () => {
    silenceAppLogs();
    mockReload = async () => {};
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    const potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    mockApp.db = db.asPlugin;
    mockApp.account = { id: potId, currency: 'JPY' };
    const repo = new MemberRepository(db.asPlugin);
    for (const name of ['Mina', 'Ken']) {
        await repo.create({ id: name, account_id: potId, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP });
    }
    members = Object.fromEntries((await repo.getAllByAccount(potId)).map((m) => [m.name, m]));

    const transactions = new TransactionRepository(db.asPlugin);
    const add = (member_id: string, n: number) => transactions.create({
        id: `${member_id}-${n}`, account_id: potId, member_id, type: 'DEPOSIT', amount: 100_000, description: `${member_id} top-up ${n}`,
        date: `2026-${String(Math.ceil(n / 28)).padStart(2, '0')}-${String(((n - 1) % 28) + 1).padStart(2, '0')}`,
        status: 'completed', created_at: STAMP, updated_at: STAMP,
    });
    for (let n = 1; n <= 34; n++) await add('Ken', n);
    for (let n = 1; n <= 12; n++) await add('Mina', n);
});

const entries = () => screen.getAllByText(/top-up \d+$/).map((entry) => entry.textContent);

it('shows the last five entries of that person, newest first, and nobody else\'s', async () => {
    render(<MemberDetailSheet member={members.Ken} isOpen onClose={() => {}} />);

    expect(await screen.findByText('Ken top-up 34')).toBeTruthy();
    expect(entries()).toEqual([34, 33, 32, 31, 30].map((n) => `Ken top-up ${n}`));
});

it('"Contributed" counts every top-up, not only the five on screen', async () => {
    render(<MemberDetailSheet member={members.Ken} isOpen onClose={() => {}} />);
    await screen.findByText('Ken top-up 34');

    expect(screen.getByText('Contributed').parentElement!.textContent).toBe('Contributed¥34,000');
    expect(screen.getByText('To Reimburse').parentElement!.textContent).toBe('To Reimburse¥0');
    expect(screen.queryByRole('button', { name: /Reimburse/ })).toBeNull();
});

it('after "Reimburse", the amount and the entry on the open sheet are the new ones', async () => {
    await new TransactionRepository(mockApp.db as SQLiteDBConnection).create({
        id: 'dinner', account_id: mockApp.account!.id, member_id: 'Ken', type: 'EXPENSE', amount: 250_000, description: 'Dinner',
        date: '2026-12-02', status: 'pending_reimbursement', created_at: STAMP, updated_at: STAMP,
    });
    const sheet = () => <MemberDetailSheet member={members.Ken} isOpen onClose={() => {}} />;
    const { rerender } = render(sheet());
    // What the app's reloadAccount() does: the same pot, read again as a new object.
    mockReload = async () => { mockApp.account = { ...mockApp.account! }; rerender(sheet()); };
    expect(await screen.findByText('Pending')).toBeTruthy();
    expect(screen.getByText('To Reimburse').parentElement!.textContent).toBe('To Reimburse¥2,500');

    fireEvent.click(screen.getByRole('button', { name: 'Reimburse ¥2,500' }));

    expect(await screen.findByText('Reimbursed')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('To Reimburse').parentElement!.textContent).toBe('To Reimburse¥0'));
    expect(screen.queryByText('Pending')).toBeNull();
    expect(screen.queryByRole('button', { name: /Reimburse/ })).toBeNull();
});

it('ignores entries that arrive after another person was opened', async () => {
    const read = TransactionRepository.prototype.getAllByAccount;
    let answerForKen = () => {};
    jest.spyOn(TransactionRepository.prototype, 'getAllByAccount').mockImplementation(async function (this: TransactionRepository, ...args) {
        const entries = await read.apply(this, args);
        if (args[1]?.memberId === 'Ken') await new Promise<void>((resolve) => { answerForKen = resolve; });
        return entries;
    });
    const { rerender } = render(<MemberDetailSheet member={members.Ken} isOpen onClose={() => {}} />);
    await act(async () => {});
    rerender(<MemberDetailSheet member={members.Mina} isOpen onClose={() => {}} />);
    expect(await screen.findByText('Mina top-up 12')).toBeTruthy();

    await act(async () => answerForKen());

    expect(entries()).toEqual([12, 11, 10, 9, 8].map((n) => `Mina top-up ${n}`));
});
