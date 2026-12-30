import { defineConfig } from '@playwright/test';

/**
 * Tests that drive the debug app on a running Android emulator.
 * Run from the repo root, with an emulator up and the APK paths set:
 *   CANDIDATE_APK=... npx playwright test -c e2e/android smoke
 */
export default defineConfig({
    testDir: '.',
    globalSetup: './watch-for-crashes.ts',
    timeout: 5 * 60_000,
    expect: { timeout: 20_000 },
    workers: 1,
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: 0,
    reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report/android' }]],
    outputDir: '../../test-results/android',
});
