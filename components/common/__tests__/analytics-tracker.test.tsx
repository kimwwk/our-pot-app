/**
 * Opening a screen is counted once in Google Analytics, with only the name of the screen.
 */
import { render } from '@testing-library/react';
import { AnalyticsTracker } from '../AnalyticsTracker';

const mockPathname = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname() }));

/** What the phone sends to Google Analytics. On Android, `setCurrentScreen` sends a screen_view too. */
const mockSent: unknown[] = [];
jest.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => true },
    registerPlugin: () => ({
        logEvent: async (event: unknown) => { mockSent.push(event); },
        setCurrentScreen: async ({ screenName }: { screenName: string }) => {
            mockSent.push({ name: 'screen_view', params: { screen_name: screenName } });
        },
    }),
}));

const screenView = (name: string) => ({
    name: 'screen_view',
    params: { screen_name: name, screen_class: name },
});

it('sends one screen view for each screen that is opened', () => {
    mockPathname.mockReturnValue('/');
    const { rerender } = render(<AnalyticsTracker />);
    expect(mockSent).toEqual([screenView('home')]);

    // Drawing the same screen again is not opening it.
    rerender(<AnalyticsTracker />);
    expect(mockSent).toEqual([screenView('home')]);

    mockPathname.mockReturnValue('/transactions');
    rerender(<AnalyticsTracker />);
    expect(mockSent).toEqual([screenView('home'), screenView('transactions')]);
});
