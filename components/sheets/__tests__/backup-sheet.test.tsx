/** What the Backup screen says about the file, in each way a backup can end on a phone. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast, Toaster } from 'sonner';
import { BackupAfterRestart } from '../BackupAfterRestart';
import { BackupSheet } from '../BackupSheet';
import { AnimatedSheet } from '@/components/common/AnimatedSheet';
import { earlierBackupIsSaved, onBackupSavedAfterRestart, saveBackupFile, userChoosesBackupPlace, type BackupOutcome } from '@/lib/platform/file-operations';

jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
const mockDb = {};
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: mockDb }) }));
jest.mock('@/lib/data/export/db-backup-exporter', () => ({
    exportDatabase: async () => new Uint8Array(),
    getDatabaseStats: async () => ({ transactionCount: 7, categoryCount: 6, memberCount: 3, accountCount: 1 }),
    createBackupFilename: () => 'ourpot-backup-20261219-120000.db',
}));
jest.mock('@/lib/platform/file-operations', () => ({
    earlierBackupIsSaved: jest.fn(), onBackupSavedAfterRestart: jest.fn(), saveBackupFile: jest.fn(), shareFile: jest.fn(), userChoosesBackupPlace: jest.fn(),
}));

const UPLOAD = 'If that is Google Drive or a similar app, open it and check that the file has finished uploading.';

beforeEach(() => {
    localStorage.clear();
    jest.mocked(saveBackupFile).mockClear();
    toast.dismiss();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() });
});

async function createBackup(outcome: BackupOutcome, { choosesPlace = true } = {}) {
    jest.mocked(userChoosesBackupPlace).mockResolvedValue(choosesPlace);
    jest.mocked(saveBackupFile).mockResolvedValue(outcome);
    render(<><BackupSheet isOpen onClose={() => {}} /><Toaster /></>);
    await screen.findByText(choosesPlace ? /You choose where to save the file/ : /you can share it to Google Drive/);
    fireEvent.click(screen.getByRole('button', { name: 'Create Backup' }));
}

it('Android 11 and newer: the backup is made and can be shared', async () => {
    await createBackup({ saved: { name: 'ourpot-backup-20261219-120000.db', uri: 'file:///Documents/ourpot-backup-20261219-120000.db' } }, { choosesPlace: false });

    await screen.findByText('Backup created successfully');
    expect(screen.getByText('ourpot-backup-20261219-120000.db')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share Backup' })).toBeTruthy();
    expect(screen.queryByText(/the place you chose/)).toBeNull();
    expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
});

it('Android 10 and older: the file has the name and the place the user chose', async () => {
    await createBackup({ saved: { name: 'our money.db', notChecked: false } });

    await screen.findByText('Backup created successfully');
    expect(screen.getByText('our money.db')).toBeTruthy();
    expect(screen.getByText(`It is in the place you chose. ${UPLOAD}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share Backup' })).toBeNull();
    expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
});

it('a file that could not be checked is not called created', async () => {
    await createBackup({ saved: { name: 'our money.db', notChecked: true } });

    await screen.findByText('Backup saved, but not checked');
    expect(screen.getByText(`The app wrote the whole file to the place you chose, but could not check it there. ${UPLOAD}`)).toBeTruthy();
    expect(screen.queryByText(/Backup created|✓/)).toBeNull();
    expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
});

it('a problem stays on the screen, and is not called a backup', async () => {
    await createBackup({ problem: 'No backup was made, because the phone is full.' });

    expect((await screen.findByRole('alert')).textContent).toBe('No backup was made, because the phone is full.');
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create Backup' }).disabled).toBe(false));
    expect(screen.queryByText(/Backup (created|saved)/)).toBeNull();
    expect(screen.getByText('Never')).toBeTruthy();
    expect(localStorage.getItem('lastBackupDate')).toBeNull();
});

describe('when the user leaves the screen while the file is still being saved', () => {
    const PROBLEM = 'The file "our money.db" is not a complete backup. Do not use it. Try again, or choose another place.';

    /** Start a backup. Gives what closes the screen, what goes to another tab, and what ends the save. */
    async function startSlowBackup() {
        let end!: (outcome: BackupOutcome) => void;
        jest.mocked(userChoosesBackupPlace).mockResolvedValue(true);
        jest.mocked(saveBackupFile).mockImplementation(() => new Promise((resolve) => { end = resolve; }));
        const app = (sheet: React.ReactNode) => <>{sheet}<Toaster /></>;
        const { rerender } = render(app(<BackupSheet isOpen onClose={() => {}} />));
        fireEvent.click(await screen.findByRole('button', { name: 'Create Backup' }));
        await waitFor(() => expect(saveBackupFile).toHaveBeenCalled());
        return {
            open: () => rerender(app(<BackupSheet isOpen onClose={() => {}} />)),
            close: () => rerender(app(<BackupSheet isOpen={false} onClose={() => {}} />)),
            goToAnotherTab: () => rerender(app(null)),
            end: (outcome: BackupOutcome) => act(async () => end(outcome)),
        };
    }

    it.each(['close', 'goToAnotherTab'] as const)('a problem is still told (%s)', async (leave) => {
        const backup = await startSlowBackup();
        backup[leave]();
        await waitFor(() => expect(screen.queryByText('Backup Database')).toBeNull());
        await backup.end({ problem: PROBLEM });

        expect(await screen.findByText(PROBLEM)).toBeTruthy();
        expect(screen.queryByText(/Backup (created|saved)/)).toBeNull();
        expect(localStorage.getItem('lastBackupDate')).toBeNull();
    });

    it('a problem is told once, on the screen, when the user came back before the save ended', async () => {
        const backup = await startSlowBackup();
        backup.close();
        backup.open();
        await backup.end({ problem: PROBLEM });

        expect((await screen.findByRole('alert')).textContent).toBe(PROBLEM);
        expect(screen.getAllByText(PROBLEM)).toHaveLength(1);
    });

    it.each(['close', 'goToAnotherTab'] as const)('a file that could not be checked is told too, in the words of the screen (%s)', async (leave) => {
        const backup = await startSlowBackup();
        backup[leave]();
        await waitFor(() => expect(screen.queryByText('Backup Database')).toBeNull());
        await backup.end({ saved: { name: 'our money.db', notChecked: true } });

        expect(await screen.findByText(`Backup saved, but not checked: our money.db. The app wrote the whole file to the place you chose, but could not check it there. ${UPLOAD}`)).toBeTruthy();
        expect(localStorage.getItem('lastBackupDate')).not.toBeNull();
    });

    it('a second backup does not start before the first one ends, and the screen says how the first one ended', async () => {
        const backup = await startSlowBackup();
        backup.goToAnotherTab();
        backup.open();
        const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Creating backup...' });
        expect(button.disabled).toBe(true);
        fireEvent.click(button);
        await backup.end({ problem: PROBLEM });

        expect((await screen.findByRole('alert')).textContent).toBe(PROBLEM);
        expect(screen.getAllByText(PROBLEM)).toHaveLength(1);
        expect(saveBackupFile).toHaveBeenCalledTimes(1);
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create Backup' }).disabled).toBe(false);
    });

    it('the message about the first backup is gone when a second one starts', async () => {
        const backup = await startSlowBackup();
        backup.goToAnotherTab();
        await backup.end({ problem: PROBLEM });
        await screen.findByText(PROBLEM);

        backup.open();
        fireEvent.click(await screen.findByRole('button', { name: 'Create Backup' }));
        await waitFor(() => expect(saveBackupFile).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByText(PROBLEM)).toBeNull());
        await backup.end({ saved: { name: 'our money.db', notChecked: false } });
        await screen.findByText('Backup created successfully');
    });
});

describe('when Android closed the app while the save screen was open', () => {
    function startAgainWith(outcome: BackupOutcome) {
        jest.mocked(userChoosesBackupPlace).mockResolvedValue(true);
        jest.mocked(onBackupSavedAfterRestart).mockReturnValue(() => {});
        render(<BackupAfterRestart />);
        expect(screen.queryByText('Backup Database')).toBeNull();
        act(() => jest.mocked(onBackupSavedAfterRestart).mock.lastCall![0](outcome));
    }

    it('says that the backup was made, and changes "Last backup"', async () => {
        startAgainWith({ saved: { name: 'our money.db', notChecked: false } });
        await screen.findByText('Backup created successfully');
        await screen.findByText(`It is in the place you chose. ${UPLOAD}`);
        expect(localStorage.getItem('lastBackupDate')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByText('Backup Database')).toBeNull());
    });

    it('no new backup starts while Android is still saving that one, and an open Backup screen says how it ended', async () => {
        let end!: () => void;
        jest.mocked(earlierBackupIsSaved).mockReturnValueOnce(new Promise((resolve) => { end = resolve; }));
        jest.mocked(userChoosesBackupPlace).mockResolvedValue(true);
        jest.mocked(onBackupSavedAfterRestart).mockReturnValue(() => {});
        render(<><BackupAfterRestart /><BackupSheet isOpen onClose={() => {}} /></>);
        expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Creating backup...' })).disabled).toBe(true);

        await act(async () => {
            jest.mocked(onBackupSavedAfterRestart).mock.lastCall![0]({ problem: 'No backup was made, because the phone is full.' });
            end();
        });
        expect((await screen.findByRole('alert')).textContent).toBe('No backup was made, because the phone is full.');
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create Backup' }).disabled).toBe(false);
    });

    it('does not open under a form that the user has open: a message says it, until a new backup starts', async () => {
        const PROBLEM = 'The file "our money.db" is not a complete backup. Do not use it. Try again, or choose another place.';
        jest.mocked(userChoosesBackupPlace).mockResolvedValue(true);
        jest.mocked(onBackupSavedAfterRestart).mockReturnValue(() => {});
        jest.mocked(saveBackupFile).mockResolvedValue({ saved: { name: 'our money.db', notChecked: false } });
        const app = (screen: React.ReactNode) => <><BackupAfterRestart />{screen}<Toaster /></>;
        const { rerender } = render(app(<AnimatedSheet isOpen onClose={() => {}} title="Add Expense">{null}</AnimatedSheet>));
        act(() => jest.mocked(onBackupSavedAfterRestart).mock.lastCall![0]({ problem: PROBLEM }));
        await screen.findByText(PROBLEM);
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(screen.getByRole('dialog', { name: 'Add Expense' })).toBeTruthy();

        rerender(app(<BackupSheet isOpen onClose={() => {}} />));
        fireEvent.click(await screen.findByRole('button', { name: 'Create Backup' }));
        await screen.findByText('Backup created successfully');
        await waitFor(() => expect(screen.queryByText(PROBLEM)).toBeNull());
    });

    it('says that no backup was made', async () => {
        startAgainWith({ problem: 'No backup was made, because you did not save the file.' });
        expect((await screen.findByRole('alert')).textContent).toBe('No backup was made, because you did not save the file.');
        await screen.findByText('Never');
        expect(localStorage.getItem('lastBackupDate')).toBeNull();
    });
});
