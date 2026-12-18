import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests of the web build (the same UI and data code as the phone app,
 * with SQLite running in the browser through jeep-sqlite).
 *
 * The app calls the AI API at NEXT_PUBLIC_BACKEND_URL. Build it pointing at this
 * server so the tests can answer those calls themselves:
 *   NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:4791 npm run build
 *   npx playwright test -c e2e/web
 */
const PORT = 4791;

export default defineConfig({
    testDir: '.',
    timeout: 60_000,
    expect: { timeout: 10_000 },
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: 0,
    workers: process.env.CI ? 2 : 1,
    reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report/web' }]],
    outputDir: '../../test-results/web',
    use: {
        baseURL: `http://127.0.0.1:${PORT}`,
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    webServer: {
        command: `node serve.mjs ../../out ${PORT}`,
        url: `http://127.0.0.1:${PORT}/`,
        reuseExistingServer: false,
    },
});
