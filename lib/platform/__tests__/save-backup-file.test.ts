/**
 * Where a backup file goes on a phone, and what the app says about it. Android and its plugins are
 * replaced here; the Android tests (e2e/android/backup-file.spec.ts) do the same on an emulator.
 */
import { App, type RestoredListenerEvent } from '@capacitor/app';
import { Filesystem } from '@capacitor/filesystem';
import { earlierBackupIsSaved, onBackupSavedAfterRestart, saveBackupFile } from '../file-operations';

const mockSaveScreen = jest.fn();
const mockWaitForCopy = jest.fn();
jest.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => true },
    registerPlugin: () => ({ save: (options: unknown) => mockSaveScreen(options), waitForCopy: () => mockWaitForCopy() }),
}));
jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn() } }));
jest.mock('@capacitor/share', () => ({ Share: {} }));
jest.mock('@capacitor/filesystem', () => ({
    Directory: { Documents: 'DOCUMENTS', Cache: 'CACHE' },
    Filesystem: { checkPermissions: jest.fn(), writeFile: jest.fn(), deleteFile: jest.fn() },
}));
const phone = jest.mocked(Filesystem);

const NAME = 'ourpot-backup-20261219-120000.db';
const BACKUP = new TextEncoder().encode('{"export":{}}');
const CONTENT = Buffer.from(BACKUP).toString('base64');
const TEMPORARY_COPY = { path: 'backup-to-save.db', directory: 'CACHE' };

/** What SaveFilePlugin.java answers, and what the app makes of it. */
const ANSWERS = [
    ['saved and read back', { data: { name: 'our money.db', checked: true } }, { saved: { name: 'our money.db', notChecked: false } }],
    ['saved where the app may not read', { data: { name: 'our money.db', checked: false } }, { saved: { name: 'our money.db', notChecked: true } }],
    ['closed', {}, { problem: 'No backup was made, because you did not save the file.' }],
    ['no save screen', { error: { message: 'This phone has no app to save files with', code: 'NO_APP' } },
        { problem: 'No backup was made, because this phone has no app to save files with.' }],
    ['file not opened', { error: { message: 'The chosen file could not be opened: null', code: 'NOT_OPENED' } },
        { problem: 'No backup was made, because the place you chose did not open the file. Try again, or choose another place.' }],
    ['writing stopped', { error: { message: 'The file is not complete: write failed: ENOSPC (No space left on device)', code: 'NOT_COMPLETE', data: { name: 'our money.db' } } },
        { problem: 'The file "our money.db" is not a complete backup. Do not use it. Try again, or choose another place.' }],
] as const;

beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    phone.writeFile.mockImplementation(async ({ path, directory }) => ({ uri: `file:///${directory}/${path}` }));
    phone.deleteFile.mockResolvedValue();
});

describe('on Android 11 and newer', () => {
    beforeEach(() => {
        phone.checkPermissions.mockResolvedValue({ publicStorage: 'granted' });
    });

    it('goes to the Documents folder without asking, and can be shared', async () => {
        expect(await saveBackupFile(BACKUP, NAME)).toEqual({ saved: { name: NAME, uri: `file:///DOCUMENTS/${NAME}` } });
        expect(phone.writeFile.mock.calls).toEqual([[{ path: NAME, data: CONTENT, directory: 'DOCUMENTS' }]]);
        expect(mockSaveScreen).not.toHaveBeenCalled();
    });
});

describe('on Android 10 and older, where the app may not write to Documents', () => {
    beforeEach(() => {
        phone.checkPermissions.mockResolvedValue({ publicStorage: 'prompt' });
    });
    afterEach(() => {
        expect(phone.writeFile.mock.calls).toEqual([[{ ...TEMPORARY_COPY, data: CONTENT }]]);
        expect(phone.deleteFile.mock.calls).toEqual([[TEMPORARY_COPY]]);
    });

    it.each(ANSWERS)('%s', async (_, answer, outcome) => {
        if ('error' in answer) mockSaveScreen.mockRejectedValue(Object.assign(new Error(), answer.error));
        else mockSaveScreen.mockResolvedValue('data' in answer ? answer.data : undefined);

        expect(await saveBackupFile(BACKUP, NAME)).toEqual(outcome);
        expect(mockSaveScreen.mock.calls).toEqual([[{ path: 'file:///CACHE/backup-to-save.db', name: NAME }]]);
        expect(phone.deleteFile.mock.invocationCallOrder[0]).toBeGreaterThan(mockSaveScreen.mock.invocationCallOrder[0]);
    });

    it.each([
        ["'writeFile' failed with: write failed: ENOSPC (No space left on device)", 'No backup was made, because the phone is full. Free some space and try again.'],
        ["'writeFile' failed withan unknown error.", 'No backup was made, because something went wrong in the app. Try again.'],
    ])('says nothing about a file when the save screen never opened (%s)', async (message, problem) => {
        phone.writeFile.mockRejectedValue(new Error(message));
        expect(await saveBackupFile(BACKUP, NAME)).toEqual({ problem });
        expect(mockSaveScreen).not.toHaveBeenCalled();
    });
});

describe('when Android closed the app while the save screen was open', () => {
    async function startAgainWith(event: Partial<RestoredListenerEvent>) {
        const told = jest.fn();
        jest.mocked(App.addListener).mockResolvedValue({ remove: async () => {} });
        onBackupSavedAfterRestart(told);
        const [name, listener] = jest.mocked(App.addListener).mock.calls[0] as unknown as [string, (event: unknown) => Promise<void>];
        expect(name).toBe('appRestoredResult');
        await listener({ pluginId: 'SaveFile', methodName: 'save', success: !event.error, ...event });
        return told.mock.calls;
    }

    it.each(ANSWERS)('%s', async (_, answer, outcome) => {
        expect(await startAgainWith(answer)).toEqual([[outcome]]);
        expect(phone.deleteFile.mock.calls).toEqual([[TEMPORARY_COPY]]);
    });

    it('waits until Android has saved the file', async () => {
        let end!: () => void;
        mockWaitForCopy.mockReturnValue(new Promise<void>((resolve) => { end = resolve; }));
        const saved = jest.fn();
        const waiting = earlierBackupIsSaved().then(saved);
        await new Promise((resolve) => setTimeout(resolve));
        expect(saved).not.toHaveBeenCalled();
        end();
        await waiting;
        expect(saved).toHaveBeenCalled();
    });

    it('does not wait for ever when Android cannot say it', async () => {
        mockWaitForCopy.mockRejectedValue(new Error('not implemented'));
        await earlierBackupIsSaved();
    });

    it('leaves the answer of another screen alone', async () => {
        expect(await startAgainWith({ pluginId: 'Share', data: { activityType: '' } })).toEqual([]);
        expect(phone.deleteFile).not.toHaveBeenCalled();
    });
});
