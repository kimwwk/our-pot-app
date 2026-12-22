/**
 * A member's avatar follows from the order people were added to the pot, so it
 * must be the same on every screen and never change for someone who stays.
 */
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, silenceAppLogs } from './helpers/app-start';
import { MemberRepository } from '@/lib/data/repositories/MemberRepository';
import { createPot } from '@/lib/data/actions/createPot';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));

let db: NodeSQLiteConnection;
let members: MemberRepository;
let potId: string;

beforeEach(async () => {
    silenceAppLogs();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    members = new MemberRepository(db.asPlugin);
    potId = String((await db.query('SELECT id FROM accounts')).values[0].id);
    await add('zoe', '2026-12-01T10:00:00.000Z');
    await add('mina', '2026-12-02T10:00:00.000Z');
    await add('mika', '2026-12-02T10:00:00.000Z'); // the same moment: the id decides
});

function add(name: string, at: string, accountId = potId) {
    return members.create({ id: `id-${name}`, account_id: accountId, name, role: 'member', is_kitty: 0, created_at: at, updated_at: at });
}

const positions = async () =>
    Object.fromEntries((await members.getHumanMembersByAccount(potId)).map((m) => [m.name, m.position]));

it('counts people in the order they were added, without the pot', async () => {
    expect(await positions()).toEqual({ zoe: 0, mika: 1, mina: 2 });
});

it('is the same from every way of reading members', async () => {
    const expected = { zoe: 0, mika: 1, mina: 2 };
    for (const all of [await members.getAllByAccount(potId), await members.getAllByAccountIncludingRemoved(potId)]) {
        expect(Object.fromEntries(all.filter((m) => !m.is_kitty).map((m) => [m.name, m.position]))).toEqual(expected);
    }
    expect((await members.getById('id-mina'))?.position).toBe(2);
});

it('stays the same when someone is renamed, removed or added, here or in another pot', async () => {
    await members.update('id-mina', { name: 'Anna' });
    await members.softDelete('id-zoe');
    const other = await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'JPY' });
    await add('kai', '2026-11-01T10:00:00.000Z', other.accountId);
    expect(await members.getNextPosition(potId)).toBe(3);
    await add('ken', '2026-12-03T10:00:00.000Z');

    expect(await positions()).toEqual({ mika: 1, Anna: 2, ken: 3 });
});

it('stores nothing', async () => {
    const columns = (await db.query('PRAGMA table_info(members)')).values.map((column) => column.name);
    expect(columns).not.toContain('position');
});
