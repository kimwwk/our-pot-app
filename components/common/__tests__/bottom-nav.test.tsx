/**
 * The bar at the bottom has four tabs. The owner does not want a fifth one:
 * the Members page opens from Home and from Settings.
 */
import { render, screen } from '@testing-library/react';
import { BottomNav } from '../BottomNav';

const mockPathname = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname() }));

/** Each tab: its name, where it goes, and if it is marked as open. */
function tabs(pathname: string) {
    mockPathname.mockReturnValue(pathname);
    render(<BottomNav />);
    return screen.getAllByRole('link').map((link) => {
        const [icon, name] = link.querySelectorAll('span');
        return [name.textContent, link.getAttribute('href'), icon.classList.contains('filled')];
    });
}

it('has Home, Transactions, Agent and Settings, and marks the open one', () => {
    expect(tabs('/agent')).toEqual([
        ['Home', '/', false],
        ['Transactions', '/transactions', false],
        ['Agent', '/agent', true],
        ['Settings', '/settings', false],
    ]);
});

it('marks no tab while the Members page is open', () => {
    expect(tabs('/members').filter(([, , open]) => open)).toEqual([]);
});
