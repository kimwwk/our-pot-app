/**
 * What the app shows when its database opens, and when it does not.
 */
import { render, screen } from '@testing-library/react';
import TabsLayout from '../layout';
import { SQLiteProvider, useSQLite } from '@/lib/data/contexts/SQLiteContext';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android' } }));
jest.mock('@/components/common/BottomNav', () => ({ BottomNav: () => null }));
jest.mock('@/components/common/PotSwitcher', () => ({ PotSwitcher: () => null }));
jest.mock('@/components/common/AnalyticsTracker', () => ({ AnalyticsTracker: () => null }));
jest.mock('@/components/sheets/BackupAfterRestart', () => ({ BackupAfterRestart: () => null }));
const mockMigrate = jest.fn();
jest.mock('@/lib/data/migrations/migrate', () => ({ runMigrations: () => mockMigrate() }));
jest.mock('@/lib/data/seed/seed', () => ({ seedData: async () => {} }));
jest.mock('@capacitor-community/sqlite', () => ({
    CapacitorSQLite: {},
    SQLiteConnection: class {
        checkConnectionsConsistency = async () => ({ result: false });
        isConnection = async () => ({ result: false });
        createConnection = async () => ({ open: async () => {} });
    },
}));

beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

function Tab() {
    return useSQLite().isInitialized ? 'tab, started' : 'tab, starting';
}
const show = () => render(<SQLiteProvider><TabsLayout><Tab /></TabsLayout></SQLiteProvider>);

it('says so in place of the tab when the database cannot be set up', async () => {
    mockMigrate.mockRejectedValue(new Error('duplicate column name: note'));
    show();

    const message = await screen.findByRole('alert');
    expect(message.textContent).toBe(
        "Our Pot couldn't open your data. Close the app and open it again. " +
        "Don't uninstall the app: that deletes your records."
    );
    expect(screen.queryByText(/tab,/)).toBeNull();
});

it('shows the tab, without the message, when the database opens', async () => {
    mockMigrate.mockResolvedValue(undefined);
    show();

    expect(screen.getByText('tab, starting')).toBeTruthy();
    expect(await screen.findByText('tab, started')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
});
