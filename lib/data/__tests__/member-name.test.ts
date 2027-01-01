/**
 * Two members of one pot can't get the same name. The pots here are read from a
 * real database, as the form that adds and renames people reads them.
 */
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, silenceAppLogs } from './helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { createPot } from '@/lib/data/actions/createPot';
import { isMemberNameTaken } from '@/lib/data/member-name';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));

const STAMP = '2026-12-01T10:00:00.000Z';
let members: MemberRepository;
let home: string;
let trip: string;

beforeEach(async () => {
    silenceAppLogs();
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    members = new MemberRepository(db.asPlugin);
    home = String((await db.query('SELECT id FROM accounts')).values[0].id);
    trip = (await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' })).accountId;
    await add('sarah', 'Sarah', home);
    await add('zoe', 'Zoë', home);
    await add('mary', 'Mary Ann', home);
    await add('kim', 'Kim', home);
    await add('ken', 'Ken', trip);
});

const add = (id: string, name: string, account_id: string) =>
    members.create({ id, account_id, name, role: 'member', is_kitty: 0, created_at: STAMP, updated_at: STAMP });

const takenForNew = async (name: string) => isMemberNameTaken(name, await members.getAllByAccount(home));
const takenFor = async (id: string, name: string) => isMemberNameTaken(name, await members.getAllByAccount(home), await members.getById(id));

it.each([
    'Sarah', 'sarah', 'SARAH', '  Sarah ', 'ZOË', 'The Pot', ' the pot',
    'Mary  Ann', // two spaces
    'Zoe\u0308', // the letter, then its accent
    'Ｋｉｍ', // full-width letters
])('refuses a new member "%s"', async (name) => {
    expect(await takenForNew(name)).toBe(true);
});

it.each(['Sara', 'Sarah K', 'Pot', ''])('allows a new member "%s"', async (name) => {
    expect(await takenForNew(name)).toBe(false);
});

it('does not count the members of another pot', async () => {
    expect(await takenForNew('Ken')).toBe(false);
});

it('does not count someone who was removed from the pot', async () => {
    await members.softDelete('sarah');
    expect(await takenForNew('Sarah')).toBe(false);
});

it('refuses to rename someone to the name of another member or of the pot', async () => {
    expect(await takenFor('zoe', 'sarah ')).toBe(true);
    expect(await takenFor('zoe', 'The pot')).toBe(true);
});

it.each(['Sarah', 'sarah', ' SARAH '])('lets Sarah be renamed to "%s", their own name', async (name) => {
    expect(await takenFor('sarah', name)).toBe(false);
});

it('lets each of two members who already have one name keep it, and refuses a third', async () => {
    await add('sarah-2', 'Sarah', home);
    expect(await takenFor('sarah', 'Sarah')).toBe(false);
    expect(await takenFor('sarah-2', 'sarah')).toBe(false);
    expect(await takenFor('zoe', 'Sarah')).toBe(true);
    expect(await takenForNew('Sarah')).toBe(true);
});
