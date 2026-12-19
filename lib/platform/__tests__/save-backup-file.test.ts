/**
 * Where a backup file goes on a phone. Android and its plugins are replaced here; the Android tests
 * (e2e/android/backup-file.spec.ts) do the same on an emulator.
 */
import { Filesystem } from '@capacitor/filesystem';
import { saveBackupFile } from '../file-operations';

const mockSaveScreen = jest.fn();
jest.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => true },
    registerPlugin: () => ({ save: (options: unknown) => mockSaveScreen(options) }),
}));
jest.mock('@capacitor/share', () => ({ Share: {} }));
jest.mock('@capacitor/filesystem', () => ({
    Directory: { Documents: 'DOCUMENTS', Cache: 'CACHE' },
    Filesystem: { checkPermissions: jest.fn(), writeFile: jest.fn(), deleteFile: jest.fn() },
}));
const phone = jest.mocked(Filesystem);

const NAME = 'ourpot-backup-20261219-120000.db';
const BACKUP = new TextEncoder().encode('{"export":{}}');
const CONTENT = Buffer.from(BACKUP).toString('base64');

beforeEach(() => {
    jest.resetAllMocks();
    phone.writeFile.mockImplementation(async ({ path, directory }) => ({ uri: `file:///${directory}/${path}` }));
    phone.deleteFile.mockResolvedValue();
});

describe('on Android 11 and newer', () => {
    beforeEach(() => {
        phone.checkPermissions.mockResolvedValue({ publicStorage: 'granted' });
    });

    it('goes to the Documents folder without asking, and can be shared', async () => {
        expect(await saveBackupFile(BACKUP, NAME)).toEqual({ name: NAME, uri: `file:///DOCUMENTS/${NAME}` });
        expect(phone.writeFile.mock.calls).toEqual([[{ path: NAME, data: CONTENT, directory: 'DOCUMENTS' }]]);
        expect(mockSaveScreen).not.toHaveBeenCalled();
    });
});

describe('on Android 10 and older, where the app may not write to Documents', () => {
    beforeEach(() => {
        phone.checkPermissions.mockResolvedValue({ publicStorage: 'prompt' });
    });
    afterEach(() => {
        expect(phone.writeFile.mock.calls).toEqual([[{ path: 'backup-to-save.db', data: CONTENT, directory: 'CACHE' }]]);
        expect(phone.deleteFile.mock.calls).toEqual([[{ path: 'backup-to-save.db', directory: 'CACHE' }]]);
        expect(phone.deleteFile.mock.invocationCallOrder[0]).toBeGreaterThan(mockSaveScreen.mock.invocationCallOrder[0]);
    });

    it('goes where the user chooses, under the name the user gave it', async () => {
        mockSaveScreen.mockResolvedValue({ name: 'our money.db' });
        expect(await saveBackupFile(BACKUP, NAME)).toEqual({ name: 'our money.db' });
        expect(mockSaveScreen.mock.calls).toEqual([[{ path: 'file:///CACHE/backup-to-save.db', name: NAME }]]);
    });

    it.each([undefined, {}])('there is no backup when the user closes the save screen (%p)', async (answer) => {
        mockSaveScreen.mockResolvedValue(answer);
        expect(await saveBackupFile(BACKUP, NAME)).toBeNull();
    });

    it('says that the file is not complete when it cannot be written', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        mockSaveScreen.mockRejectedValue(new Error('The file was not saved: No space left on device'));
        await expect(saveBackupFile(BACKUP, NAME)).rejects.toThrow('The backup was not saved. If you see the file, it is not complete: delete it and try again.');
    });
});
