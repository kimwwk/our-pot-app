/**
 * @jest-environment jsdom
 */
/**
 * Which pot is open after switching and reloading, for every screen that uses
 * the account context: a reload shows the open pot's latest data and never
 * opens another one, also after a switch that failed.
 */
import { createElement, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { NodeSQLiteConnection } from './helpers/node-sqlite';
import { startApp, silenceAppLogs } from './helpers/app-start';
import { AccountProvider, useAccount } from '@/lib/data/contexts/AccountContext';
import { AccountRepository } from '@/lib/data/repositories/AccountRepository';
import { createPot } from '@/lib/data/actions/createPot';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
const mockApp: { db: unknown } = { db: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db, isInitialized: true }) }));

let accounts: AccountRepository;
let homeId: string;
let tripId: string;

beforeEach(async () => {
    silenceAppLogs();
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    accounts = new AccountRepository(db.asPlugin);
    homeId = (await accounts.getAll())[0].id;
    localStorage.setItem('activeAccountId', homeId);
    tripId = (await createPot(db.asPlugin, { name: 'Trip', emoji: '✈️', currency: 'CAD' })).accountId;
});

afterEach(() => {
    jest.restoreAllMocks();
});

async function openApp() {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(AccountProvider, null, children);
    const { result } = renderHook(() => useAccount(), { wrapper });
    await waitFor(() => expect(result.current.account?.id).toBe(homeId));
    return {
        openPot: () => ({ id: result.current.account?.id, name: result.current.account?.name }),
        switchTo: (id: string) => act(() => result.current.switchAccount(id)),
        reload: () => act(() => result.current.reloadAccount()),
        app: result,
    };
}

it('a reload shows the changes to the open pot, before and after switching', async () => {
    const { openPot, switchTo, reload, app } = await openApp();

    await accounts.update(homeId, { name: 'Flat' });
    await reload();
    expect(openPot()).toEqual({ id: homeId, name: 'Flat' });

    await switchTo(tripId);
    expect(openPot()).toEqual({ id: tripId, name: 'Trip' });
    await accounts.update(tripId, { name: 'Japan' });
    await reload();
    expect(openPot()).toEqual({ id: tripId, name: 'Japan' });
    expect(app.current.accounts.map((pot) => pot.name).sort()).toEqual(['Flat', 'Japan']);
    expect(app.current.isLoading).toBe(false);

    await switchTo(homeId);
    await reload();
    expect(openPot()).toEqual({ id: homeId, name: 'Flat' });
    expect(localStorage.getItem('activeAccountId')).toBe(homeId);
});

it.each([
    ['cannot be read', () => jest.spyOn(AccountRepository.prototype, 'getById').mockRejectedValueOnce(new Error('disk I/O error'))],
    ['is gone', () => jest.spyOn(AccountRepository.prototype, 'getById').mockResolvedValueOnce(null)],
])('after a switch to a pot that %s, a reload stays on the pot on screen', async (_, breakSwitch) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { openPot, switchTo, reload, app } = await openApp();

    breakSwitch();
    await switchTo(tripId);
    expect(openPot().id).toBe(homeId);
    await accounts.update(homeId, { name: 'Flat' });
    await reload();

    expect(openPot()).toEqual({ id: homeId, name: 'Flat' });
    expect(localStorage.getItem('activeAccountId')).toBe(homeId);
    expect(app.current.isLoading).toBe(false);
});
