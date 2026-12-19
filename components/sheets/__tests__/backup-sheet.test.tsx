/** What the Backup screen says about the file, in each way a backup can end on a phone. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Toaster } from 'sonner';
import { BackupSheet } from '../BackupSheet';
import { saveBackupFile, userChoosesBackupPlace } from '@/lib/platform/file-operations';

jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
const mockDb = {};
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockDb }) }));
jest.mock('@/lib/data/export/db-backup-exporter', () => ({
    exportDatabase: async () => new Uint8Array(),
    getDatabaseStats: async () => ({ transactionCount: 7, categoryCount: 6, memberCount: 3, accountCount: 1 }),
    createBackupFilename: () => 'ourpot-backup-20261219-120000.db',
}));
jest.mock('@/lib/platform/file-operations', () => ({ saveBackupFile: jest.fn(), shareFile: jest.fn(), userChoosesBackupPlace: jest.fn() }));

beforeEach(() => {
    localStorage.clear();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() });
});

async function createBackup({ choosesPlace, saved }: { choosesPlace: boolean; saved: Awaited<ReturnType<typeof saveBackupFile>> }) {
    jest.mocked(userChoosesBackupPlace).mockResolvedValue(choosesPlace);
    jest.mocked(saveBackupFile).mockResolvedValue(saved);
    render(<><BackupSheet isOpen onClose={() => {}} /><Toaster /></>);
    await screen.findByText(choosesPlace ? /You choose where to save the file/ : /you can share it to Google Drive/);
    fireEvent.click(screen.getByRole('button', { name: 'Create Backup' }));
}

it('Android 11 and newer: the backup is made and can be shared', async () => {
    await createBackup({ choosesPlace: false, saved: { name: 'ourpot-backup-20261219-120000.db', uri: 'file:///Documents/ourpot-backup-20261219-120000.db' } });

    await screen.findByText('Backup created successfully');
    expect(screen.getByText('ourpot-backup-20261219-120000.db')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share Backup' })).toBeTruthy();
    expect(screen.queryByText('It is in the place you chose.')).toBeNull();
    expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
});

it('Android 10 and older: the file has the name and the place the user chose', async () => {
    await createBackup({ choosesPlace: true, saved: { name: 'our money.db' } });

    await screen.findByText('Backup created successfully');
    expect(screen.getByText('our money.db')).toBeTruthy();
    expect(screen.getByText('It is in the place you chose.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share Backup' })).toBeNull();
    expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
});

it('Android 10 and older: closing the save screen is not called a backup', async () => {
    await createBackup({ choosesPlace: true, saved: null });

    await screen.findByText('No backup was made, because you did not save the file.');
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create Backup' }).disabled).toBe(false));
    expect(screen.queryByText(/Backup created/)).toBeNull();
    expect(screen.getByText('Never')).toBeTruthy();
    expect(localStorage.getItem('lastBackupDate')).toBeNull();
});
