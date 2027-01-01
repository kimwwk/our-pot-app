/**
 * Adding and renaming people in Manage Members, on a real SQLite database: a
 * name that someone in the pot already has is refused in the form, and nothing
 * is written.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ManageMembersSheet } from '../ManageMembersSheet';
import { useMembers } from '@/lib/data/hooks/useMembers';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
const mockApp: { db: unknown; account: { id: string } | null } = { db: null, account: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: mockApp.account }) }));

const STAMP = '2026-12-01T10:00:00.000Z';
const TAKEN = 'Someone in this pot already has this name.';
let db: NodeSQLiteConnection;

/** The sheet with the members Settings gives it. */
function Members() {
    const { members, refetch } = useMembers();
    return <ManageMembersSheet isOpen onClose={() => {}} members={members} onUpdate={refetch} />;
}

/** Open Manage Members on a pot with these people. */
async function openWith(...people: string[]) {
    silenceAppLogs();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    const potId = (await db.query('SELECT id FROM accounts')).values[0].id as string;
    mockApp.db = db.asPlugin;
    mockApp.account = { id: potId };
    for (const [i, name] of people.entries()) {
        await new MemberRepository(db.asPlugin).create({
            id: `${name}-${i}`, account_id: potId, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP,
        });
    }
    render(<Members />);
    await screen.findAllByRole('button', { name: `Edit ${people[0]}` });
}

const people = async () => (await db.query('SELECT name FROM members WHERE is_kitty = 0 ORDER BY name')).values.map(({ name }) => name);
const type = (name: string) => fireEvent.change(screen.getByPlaceholderText('e.g. Alice'), { target: { value: name } });
const tapAdd = () => fireEvent.click(screen.getByRole('button', { name: 'Add Member' }));
const tapSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
const openAdd = () => fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
const openEdit = (name: string, nth = 0) => fireEvent.click(screen.getAllByRole('button', { name: `Edit ${name}` })[nth]);

it('says that a new name is taken and adds nobody, until the name is another one', async () => {
    await openWith('Sarah');
    openAdd();
    expect(screen.queryByText(TAKEN)).toBeNull();

    for (const name of ['Sarah', ' sarah ', 'The Pot']) {
        type(name);
        expect(screen.getByText(TAKEN)).toBeTruthy();
        tapAdd();
        expect(screen.getByPlaceholderText('e.g. Alice')).toBeTruthy(); // still open
    }
    expect(await people()).toEqual(['Sarah']);

    type('Sarah K');
    expect(screen.queryByText(TAKEN)).toBeNull();
    tapAdd();
    await screen.findByRole('button', { name: 'Edit Sarah K' });
    expect(await people()).toEqual(['Sarah', 'Sarah K']);
});

it('refuses to rename someone to a name that is taken, and saves their own name in other letters', async () => {
    await openWith('Ken', 'Sarah');
    openEdit('Ken');
    expect(screen.queryByText(TAKEN)).toBeNull();
    type('SARAH');
    expect(screen.getByText(TAKEN)).toBeTruthy();
    tapSave();
    expect(await people()).toEqual(['Ken', 'Sarah']);

    type('KEN');
    expect(screen.queryByText(TAKEN)).toBeNull();
    tapSave();
    await screen.findByRole('button', { name: 'Edit KEN' });
    expect(await people()).toEqual(['KEN', 'Sarah']);
});

it('shows two people who already have one name as before, and either can be saved or renamed', async () => {
    await openWith('Sarah', 'Sarah');
    expect(screen.getAllByRole('button', { name: 'Edit Sarah' })).toHaveLength(2);

    openEdit('Sarah', 1);
    expect(screen.queryByText(TAKEN)).toBeNull();
    type('Sarah K');
    tapSave();
    await screen.findByRole('button', { name: 'Edit Sarah K' });
    expect(await people()).toEqual(['Sarah', 'Sarah K']);
});

it('adds one person when the button is tapped twice', async () => {
    await openWith('Sarah');
    openAdd();
    type('Ken');
    const button = screen.getByRole('button', { name: 'Add Member' });
    fireEvent.click(button);
    fireEvent.click(button); // the sheet is still sliding away

    await screen.findByRole('button', { name: 'Edit Ken' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await people()).toEqual(['Ken', 'Sarah']);
});
