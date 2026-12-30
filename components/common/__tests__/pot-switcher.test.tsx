/** The pot list in the header, on the app's own account context and a real SQLite database. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PotSwitcher } from '../PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { createPot } from '@/lib/data/actions/createPot';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
jest.mock('@/components/sheets/PotSheet', () => ({ PotSheet: () => null }));
const mockApp: { db: unknown } = { db: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db, isInitialized: true }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
let db: NodeSQLiteConnection;
let members: MemberRepository;
let homeId: string;
let tripId: string;

const addPerson = (name: string, account_id: string) =>
    members.create({ id: name, account_id, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP });

/** The open pot with Mina, Ken and Jo, and another one with Yui. Each also has The Pot itself. */
beforeEach(async () => {
    silenceAppLogs();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    members = new MemberRepository(db.asPlugin);
    await db.run(`UPDATE accounts SET name = 'Home pot', currency = 'CAD'`);
    homeId = String((await db.query('SELECT id FROM accounts')).values[0].id);
    localStorage.setItem('activeAccountId', homeId);
    tripId = (await createPot(db.asPlugin, { name: 'Trip', currency: 'JPY', emoji: 'lucide:plane' })).accountId;
    for (const name of ['Mina', 'Ken', 'Jo']) await addPerson(name, homeId);
    await addPerson('Yui', tripId);
});

afterEach(() => {
    jest.restoreAllMocks();
});

const renderApp = () => render(<AccountProvider><PotSwitcher /></AccountProvider>);
const tapHeader = async () => fireEvent.click(await screen.findByRole('button', { name: /Current Pot Home pot/ }));

/** The line under each pot's name in the open list. */
function lines() {
    const list = screen.getByText('Switch Pot').parentElement!;
    return Object.fromEntries([...list.querySelectorAll('button')].map((button) => {
        const [name, line] = button.querySelectorAll('p');
        return [name.textContent, line.textContent];
    }));
}

async function closeList() {
    await tapHeader();
    await waitFor(() => expect(screen.queryByText('Switch Pot')).toBeNull());
}

it('shows the amount and the number of people of each pot, also of one that is not open', async () => {
    renderApp();
    await tapHeader();

    await waitFor(() => expect(lines()).toEqual({ 'Home pot': 'CA$0.00 · 3 members', Trip: 'JP¥0 · 1 member' }));
});

it('does not count a removed person, and says 0 when nobody is left', async () => {
    await members.softDelete('Ken');
    await members.softDelete('Yui');
    renderApp();
    await tapHeader();

    await waitFor(() => expect(lines()).toEqual({ 'Home pot': 'CA$0.00 · 2 members', Trip: 'JP¥0 · 0 members' }));
});

it('follows people who are added or removed, in any pot, while the app stays open', async () => {
    renderApp();
    await tapHeader();
    await waitFor(() => expect(lines()['Home pot']).toBe('CA$0.00 · 3 members'));
    await closeList();

    await members.softDelete('Mina');
    await addPerson('Haruto', tripId);
    await tapHeader();

    await waitFor(() => expect(lines()).toEqual({ 'Home pot': 'CA$0.00 · 2 members', Trip: 'JP¥0 · 2 members' }));
});

it('shows the amount alone when the people cannot be counted, also after it could count them before', async () => {
    renderApp();
    await tapHeader();
    await waitFor(() => expect(lines()['Home pot']).toBe('CA$0.00 · 3 members'));
    await closeList();

    jest.spyOn(console, 'error').mockImplementation(() => {});
    const count = jest.spyOn(MemberRepository.prototype, 'countPeopleByPot').mockRejectedValue(new Error('disk I/O error'));
    await tapHeader();
    await act(async () => {});

    expect(count).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual({ 'Home pot': 'CA$0.00', Trip: 'JP¥0' });
});

it('only reads: every record is the same after the list was opened', async () => {
    const everything = async () => [await db.query('SELECT * FROM accounts'), await db.query('SELECT * FROM members')];
    const before = await everything();
    renderApp();
    await tapHeader();
    await waitFor(() => expect(lines()['Home pot']).toContain('members'));

    expect(await everything()).toEqual(before);
});
