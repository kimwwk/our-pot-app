import { readdirSync, readFileSync } from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const SOURCES = ['app', 'components', 'lib', 'public'];
const GOOGLE_FONTS = /next\/font\/google|fonts\.(googleapis|gstatic)\.com/;

function sourceFiles(): string[] {
    return SOURCES.flatMap((folder) =>
        readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.(tsx?|jsx?|mjs|css|html|svg|json)$/.test(file) && !file.includes('__tests__'))
            .map((file) => path.join(folder, file)));
}

// A font from Google is missing offline, where icons then show as words, and
// next/font/google fails the build when its download fails. See app/fonts/README.md.
it('never asks Google for a font', () => {
    const files = sourceFiles();
    expect(files).toContain(path.join('app', 'layout.tsx'));
    expect(files.filter((file) => GOOGLE_FONTS.test(readFileSync(path.join(ROOT, file), 'utf8')))).toEqual([]);
});
