/**
 * The app's own storage on the phone, in memory, with the parts of @capacitor/filesystem
 * that the app uses there. Tests that use it must replace the plugin:
 *   jest.mock('@capacitor/filesystem', () => jest.requireActual('./helpers/phone-files'));
 */
import type { NodeSQLiteConnection } from './node-sqlite';

export const Directory = { Data: 'DATA' };
export const Encoding = { UTF8: 'utf8' };

const files = new Map<string, string>();
let app: NodeSQLiteConnection | null = null;

interface Location {
    path: string;
    directory: string;
}

function inAppStorage({ path, directory }: Location): string {
    if (directory !== Directory.Data) throw new Error(`${path} is outside the app's own storage`);
    return path;
}

export const Filesystem = {
    async writeFile({ data, encoding, ...location }: Location & { data: string; encoding: string; recursive: boolean }) {
        if (encoding !== Encoding.UTF8) throw new Error('Without an encoding the plugin expects base64');
        app?.countStep();
        files.set(inAppStorage(location), data.slice(0, data.length / 2)); // what is there if the app is closed now
        app?.countStep();
        files.set(inAppStorage(location), data);
    },
    async readFile(location: Location & { encoding: string }) {
        app?.assertAppRuns();
        const data = files.get(inAppStorage(location));
        if (data === undefined) {
            throw Object.assign(new Error(`'readFile' failed because file at '${location.path}' does not exist.`), { code: 'OS-PLUG-FILE-0008' });
        }
        return { data };
    },
    async readdir(location: Location) {
        app?.assertAppRuns();
        const folder = `${inAppStorage(location)}/`;
        const names = [...files.keys()].filter((path) => path.startsWith(folder)).map((path) => path.slice(folder.length));
        if (names.length === 0) throw new Error('Directory does not exist');
        return { files: names.map((name) => ({ name })) };
    },
    async deleteFile(location: Location) {
        app?.countStep();
        files.delete(inAppStorage(location));
    },
};

export const phoneFiles = {
    paths: () => [...files.keys()],
    save: () => new Map(files),
    /** Put back what save() gave, or nothing for a new install. */
    reset: (saved: Map<string, string> = new Map()) => {
        files.clear();
        saved.forEach((data, path) => files.set(path, data));
    },
    /** File storage stops working when this connection's app is closed. */
    usedBy: (connection: NodeSQLiteConnection) => {
        app = connection;
    },
};
