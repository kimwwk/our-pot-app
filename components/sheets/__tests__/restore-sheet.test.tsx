/**
 * The restore screen says what happens to the data that is saved on the phone, before the user
 * agrees. Only one safety copy is kept, so a restore can delete the one that is there.
 *
 * The database, the checks and the safety copy are the real ones. Only the file picker and the
 * phone's storage are replaced.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { webcrypto } from 'crypto';
import { TextDecoder, TextEncoder } from 'util';
import { RestoreSheet } from '../RestoreSheet';
import { silenceAppLogs, startApp } from '@/lib/data/__tests__/helpers/app-start';
import { makeBackupJson } from '@/lib/data/__tests__/helpers/backup-file';
import { createV2_1_1Database } from '@/lib/data/__tests__/helpers/databases';
import { NodeSQLiteConnection } from '@/lib/data/__tests__/helpers/node-sqlite';
import { Filesystem, phoneFiles } from '@/lib/data/__tests__/helpers/phone-files';

jest.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: jest.fn(() => 'android') } }));
jest.mock('@capacitor/filesystem', () => jest.requireActual('@/lib/data/__tests__/helpers/phone-files'));
const mockApp: { db: unknown; startScreensAgain: jest.Mock; file: Uint8Array } = { db: null, startScreensAgain: jest.fn(), file: new Uint8Array() };
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => mockApp }));
jest.mock('@/lib/platform/file-operations', () => ({ pickBackupFile: async () => ({ name: 'backup.db', data: mockApp.file }) }));

// Every WebView has these; jsdom does not.
Object.assign(globalThis, { TextEncoder, TextDecoder });
Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle });

const WILL_BE_DELETED = /^The data saved on 19 Dec, \d\d:\d\d will be deleted\. Only the data on the phone now is kept\.$/;
const STAYS = /^Nothing changed since the last restore, so undo will still go back to the data saved on 19 Dec, \d\d:\d\d\.$/;
const SAVED_FIRST = 'The data on the phone now is saved first, so you can come back to it.';

let db: NodeSQLiteConnection;

beforeEach(async () => {
    silenceAppLogs();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-12-19T12:00:00.000Z');
    phoneFiles.reset();
    db = await NodeSQLiteConnection.create();
    await startApp(db.asPlugin);
    mockApp.db = db.asPlugin;
    mockApp.startScreensAgain.mockClear();
    mockApp.file = new TextEncoder().encode(JSON.stringify(await makeBackupJson((await createV2_1_1Database()).asPlugin)));
});

afterEach(() => jest.restoreAllMocks());

/** Open the screen and pick the backup, up to the step where the user has to agree. */
async function chooseFile() {
    const { unmount } = render(<RestoreSheet isOpen onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Select Backup File' }));
    await screen.findByText('This backup contains:');
    return unmount;
}

async function restore() {
    const unmount = await chooseFile();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Backup' }));
    await waitFor(() => expect(mockApp.startScreensAgain).toHaveBeenCalled());
    unmount();
}

it('the first restore says that the data on the phone is saved', async () => {
    await chooseFile();

    expect(screen.getByText(SAVED_FIRST)).toBeTruthy();
    expect(screen.queryByText(WILL_BE_DELETED)).toBeNull();
    expect(screen.queryByText(STAYS)).toBeNull();
});

it('another restore says that the older data stays when nothing changed since', async () => {
    await restore();
    await chooseFile();

    expect(screen.getByText(STAYS)).toBeTruthy();
    expect(screen.queryByText(WILL_BE_DELETED)).toBeNull();
    expect(screen.queryByText(SAVED_FIRST)).toBeNull();
});

it('another restore says that the older data will be deleted when something changed since', async () => {
    await restore();
    await db.run(`UPDATE transactions SET note = 'Added after the restore'`);
    await chooseFile();

    expect(screen.getByText(WILL_BE_DELETED)).toBeTruthy();
    expect(screen.queryByText(STAYS)).toBeNull();
    expect(screen.queryByText(SAVED_FIRST)).toBeNull();
});

it('undo deletes nothing, and says so', async () => {
    await restore();
    render(<RestoreSheet isOpen onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Last Restore' }));

    expect(screen.getByText(SAVED_FIRST)).toBeTruthy();
    expect(screen.queryByText(WILL_BE_DELETED)).toBeNull();
});

it('a safety copy that cannot be read stops the restore before the user can agree to it', async () => {
    await restore();
    jest.spyOn(Filesystem, 'readFile').mockRejectedValue(new Error("'readFile' failed with: I/O error"));
    render(<RestoreSheet isOpen onClose={() => {}} />);

    const unreadable = "The safety copy from before your last restore can't be read, so close the app and try again.";
    expect(await screen.findByText(unreadable)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Select Backup File' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Select Backup File' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(unreadable)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Restore Backup' })).toBeNull();
});
