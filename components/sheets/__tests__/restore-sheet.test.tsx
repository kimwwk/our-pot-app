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

const WILL_BE_DELETED = /^The data this phone had until 19 Dec, \d\d:\d\d will be deleted for good\. After this restore, undo goes back to the data on the phone now\.$/;
const STAYS = /^Nothing changed since the last restore, so undo will still go back to the data this phone had until 19 Dec, \d\d:\d\d\.$/;
const SAVED_FIRST = 'The data on the phone now is saved first, so you can come back to it.';
const AGREE = 'I understand this will replace my current data';
const AGREE_TO_DELETE = `${AGREE} and delete the older data for good`;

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
    mockApp.startScreensAgain.mockClear();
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
    expect(screen.getByRole('checkbox', { name: AGREE })).toBeTruthy();
    expect(screen.queryByText(WILL_BE_DELETED)).toBeNull();
    expect(screen.queryByText(SAVED_FIRST)).toBeNull();
});

it('another restore says that the older data will be deleted when something changed since', async () => {
    await restore();
    await db.run(`UPDATE transactions SET note = 'Added after the restore'`);
    await chooseFile();

    expect(screen.getByText(WILL_BE_DELETED)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: AGREE_TO_DELETE })).toBeTruthy();
    expect(screen.queryByText(STAYS)).toBeNull();
    expect(screen.queryByText(SAVED_FIRST)).toBeNull();
});

it('undo deletes nothing, and says so', async () => {
    await restore();
    render(<RestoreSheet isOpen onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Last Restore' }));

    expect(screen.getByText(/^You will go back to the data this phone had until 19 Dec, \d\d:\d\d\. /)).toBeTruthy();
    expect(screen.getByText(SAVED_FIRST)).toBeTruthy();
    expect(screen.queryByText(WILL_BE_DELETED)).toBeNull();
});

describe('a safety copy that cannot be read', () => {
    const READ_FAILED = "The older data saved for undo can't be read, so you can't undo now. Closing the app and opening it again may help.";
    const WILL_BE_LOST = "The older data saved for undo can't be read. Closing the app and opening it again may help. "
        + 'If you go on, it will be deleted for good. After this restore, undo goes back to the data on the phone now.';
    const readFile = Filesystem.readFile;

    /** The phone can still write files and read other ones. Gives the path of the copy. */
    function breakSafetyCopy(): string {
        const [copy] = phoneFiles.paths();
        jest.spyOn(Filesystem, 'readFile').mockImplementation(async (file) => {
            if (file.path === copy) throw new Error("'readFile' failed with: I/O error");
            return readFile(file);
        });
        return copy;
    }

    it('is deleted by a restore after the user was told and went on, and undo then works again', async () => {
        await restore();
        const broken = breakSafetyCopy();
        await db.run(`UPDATE transactions SET note = 'Added after the restore'`);
        const { unmount } = render(<RestoreSheet isOpen onClose={() => {}} />);
        expect(await screen.findByText(READ_FAILED)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Undo Last Restore' })).toBeNull();
        unmount();

        const close = await chooseFile();
        expect(screen.getByText(WILL_BE_LOST)).toBeTruthy();
        expect(screen.getByRole('checkbox', { name: AGREE_TO_DELETE })).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Restore Backup' }) as HTMLButtonElement).disabled).toBe(true);
        expect(phoneFiles.paths()).toEqual([broken]);
        close();

        await restore();
        expect(phoneFiles.paths()).toHaveLength(1);
        expect(phoneFiles.paths()).not.toContain(broken);
        render(<RestoreSheet isOpen onClose={() => {}} />);
        expect(await screen.findByRole('button', { name: 'Undo Last Restore' })).toBeTruthy();
    });

    it('stops a restore when the user was not told yet, and tells them when they pick the file again', async () => {
        await restore();
        const unmount = await chooseFile();
        expect(screen.getByText(STAYS)).toBeTruthy();
        const broken = breakSafetyCopy();
        fireEvent.click(screen.getByRole('checkbox'));
        fireEvent.click(screen.getByRole('button', { name: 'Restore Backup' }));

        expect(await screen.findByText(READ_FAILED)).toBeTruthy();
        expect(screen.getByText('Your data was not changed.')).toBeTruthy();
        expect(mockApp.startScreensAgain).not.toHaveBeenCalled();
        expect(phoneFiles.paths()).toEqual([broken]);
        unmount();

        await chooseFile();
        expect(screen.getByText(WILL_BE_LOST)).toBeTruthy();
    });
});
