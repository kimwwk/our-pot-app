/** The pot list in the header, on the app's own account context and a real SQLite database. */
import { fireEvent, render, screen } from '@testing-library/react';
import { PotSwitcher } from '../PotSwitcher';
import { AccountProvider } from '@/lib/data/contexts/AccountContext';
import { createPot } from '@/lib/data/actions/createPot';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { startApp, silenceAppLogs } from '@/lib/data/__tests__/helpers/app-start';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'web') } }));
jest.mock('@/components/sheets/PotSheet', () => ({ PotSheet: () => null }));
const mockApp: { db: unknown } = { db: null };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockApp.db, isInitialized: true }) }));

it('shows the name and the amount of each pot, and no number of members', async () => {
    silenceAppLogs();
    const db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    await db.run(`UPDATE accounts SET name = 'Home pot', currency = 'CAD'`);
    localStorage.setItem('activeAccountId', String((await db.query('SELECT id FROM accounts')).values[0].id));
    await createPot(db.asPlugin, { name: 'Trip', currency: 'JPY', emoji: 'lucide:plane' });
    render(<AccountProvider><PotSwitcher /></AccountProvider>);

    fireEvent.click(await screen.findByRole('button', { name: /Current Pot Home pot/ }));

    const list = screen.getByText('Switch Pot').parentElement!;
    const pots = [...list.querySelectorAll('button')].map((button) => [...button.querySelectorAll('p')].map((line) => line.textContent));
    expect(pots).toHaveLength(2);
    expect(pots).toEqual(expect.arrayContaining([['Home pot', '$0.00'], ['Trip', '¥0']]));
});
