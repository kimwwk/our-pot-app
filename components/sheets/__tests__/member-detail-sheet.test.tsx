/**
 * The sheet that opens when a person is tapped on the Members page: every entry
 * recorded under them, on a real SQLite database.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemberDetailSheet } from '../MemberDetailSheet';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { TransactionRepository } from '@/lib/data/repositories/TransactionRepository';
import type { Member } from '@/lib/data/types';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
const mockApp: { db: unknown; account: { id: string; currency: string } | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account, reloadAccount: jest.fn() }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let members: Record<string, Member>;

beforeEach(async () => {
    silenceAppLogs();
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

it('shows every entry of that person, and nobody else\'s', async () => {
    render(<MemberDetailSheet member={members.Mina} isOpen onClose={() => {}} />);

    expect(await screen.findByText('Mina top-up 12')).toBeTruthy();
    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(12);
    expect(screen.queryByText(/Ken top-up/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
});

it('shows a long history in two steps, newest first', async () => {
    render(<MemberDetailSheet member={members.Ken} isOpen onClose={() => {}} />);

    expect(await screen.findByText('Ken top-up 34')).toBeTruthy();
    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 34 entries' }));
    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(34);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
});

it('shows the first entries again after it was closed', async () => {
    const onClose = jest.fn();
    const { rerender } = render(<MemberDetailSheet member={members.Ken} isOpen onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show all 34 entries' }));
    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(34);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<MemberDetailSheet member={null} isOpen={false} onClose={onClose} />);
    rerender(<MemberDetailSheet member={members.Ken} isOpen onClose={onClose} />);

    expect(await screen.findByRole('button', { name: 'Show all 34 entries' })).toBeTruthy();
    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(20);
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

    expect(screen.getAllByText(/top-up \d+$/)).toHaveLength(12);
    expect(screen.queryByText(/Ken top-up/)).toBeNull();
});
