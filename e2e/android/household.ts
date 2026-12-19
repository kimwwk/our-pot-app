/**
 * A household's worth of data written the way the app writes it: two pots, deleted rows,
 * quotes, emoji, multi-line notes and AI proposals in every state.
 */
import fs from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { execute } from './app';

const FIXTURE_DATA = path.join(__dirname, '../../lib/data/__tests__/fixtures/v2.1.1/data.sql');

export async function addHousehold(page: Page) {
    const withoutComments = fs.readFileSync(FIXTURE_DATA, 'utf8')
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n');
    await execute(page, withoutComments);
}
