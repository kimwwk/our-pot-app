/**
 * Runs once around all the tests (playwright.config.ts). Each test already fails for a crash of the
 * app (diagnostics.ts). The last look here finds one that Android logged after the last test.
 */
import { findCrash, forgetCrashes } from './diagnostics';

export default async function watchForCrashes() {
    await forgetCrashes();
    return async () => {
        const crash = await findCrash();
        if (crash) throw crash;
    };
}
