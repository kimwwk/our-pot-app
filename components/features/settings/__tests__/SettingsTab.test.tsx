/**
 * Settings links to the privacy policy, as Google Play's User Data policy asks
 * of apps that handle financial data. "Manage Members" opens the list of members.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsTab } from '../SettingsTab';
import { PRIVACY_POLICY_URL } from '@/lib/constants/links';

jest.mock('next-themes', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('next/image', () => ({ __esModule: true, default: () => null }));
const mockAccount = { id: 'pot-1', name: 'Home', currency: 'GBP' };
jest.mock('@/lib/data/contexts/AccountContext', () => ({
    useAccount: () => ({ account: mockAccount, reloadAccount: jest.fn() }),
}));
jest.mock('@/lib/data/contexts/SQLiteContext', () => ({ useSQLite: () => ({ db: null }) }));
jest.mock('@/lib/data/hooks/useCategories', () => ({ useCategories: () => ({ categories: [], refetch: jest.fn() }) }));
const mockMembers = [['The Pot', 1], ['Mina', 0], ['Ken', 0]].map(([name, is_kitty]) => ({ id: name, name, is_kitty }));
jest.mock('@/lib/data/hooks/useMembers', () => ({ useMembers: () => ({ members: mockMembers }) }));
jest.mock('@/lib/data/repositories/AccountRepository', () => ({ AccountRepository: jest.fn() }));
jest.mock('@/lib/utils/debug-logger', () => ({ clearDebugLogs: jest.fn() }));
jest.mock('@/lib/utils/app-info', () => ({ getAppInfo: () => Promise.resolve({ version: '2.1.2', name: 'OurPot' }) }));
jest.mock('@/components/sheets/BackupSheet', () => ({ BackupSheet: () => null }));
jest.mock('@/components/sheets/RestoreSheet', () => ({ RestoreSheet: () => null }));
jest.mock('@/components/sheets/ManageCategoriesSheet', () => ({ ManageCategoriesSheet: () => null }));
jest.mock('@/components/sheets/PotSheet', () => ({ PotSheet: () => null }));

describe('Settings privacy policy row', () => {
    it('links to the privacy policy and opens it outside the app', async () => {
        render(<SettingsTab />);
        await screen.findByText('v2.1.2');

        const link = screen.getByRole('link', { name: /Privacy Policy/ });
        expect(link.getAttribute('href')).toBe(PRIVACY_POLICY_URL);
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    });

    it('points at a page on another host, so Android hands it to the browser', () => {
        // The Android app itself is served from https://localhost; a relative or
        // localhost URL would load inside the app instead of the phone's browser.
        const url = new URL(PRIVACY_POLICY_URL);
        expect(url.protocol).toBe('https:');
        expect(url.hostname).not.toBe('localhost');
        expect(url.pathname).toBe('/privacy');
    });
});

it('has one row about members, and it opens the list of members', async () => {
    render(<SettingsTab />);
    await screen.findByText('v2.1.2');

    fireEvent.click(screen.getByRole('button', { name: /member/i })); // fails if there are two
    expect(screen.getByRole('button', { name: /Manage Members/ }).textContent).toContain('2 members');
    expect(await screen.findByRole('heading', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add member' })).toBeTruthy();
});
