/**
 * The month slider's arrows move to the nearest month that has a button,
 * even when the selected month is not in the list (its last entry was just
 * deleted, so the list of months shrank around it).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { MonthSlider } from '../MonthSlider';
import { monthKey } from '@/lib/utils/months';

beforeAll(() => {
    // jsdom has no layout, so no scrolling.
    Element.prototype.scrollIntoView = jest.fn();
});

const months = [new Date(2024, 4, 1), new Date(2024, 5, 1), new Date(2026, 10, 1), new Date(2026, 11, 1)];

function slider(selectedMonth: Date) {
    const onMonthChange = jest.fn();
    render(<MonthSlider months={months} selectedMonth={selectedMonth} onMonthChange={onMonthChange} />);
    const chosen = () => onMonthChange.mock.calls.map(([month]) => monthKey(month));
    return { chosen };
}

it('moves one month back and forward from a month in the list', () => {
    const { chosen } = slider(new Date(2026, 10, 1));

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));

    expect(chosen()).toEqual(['2024-06', '2026-12']);
});

it('from a month that is not in the list, goes to the nearest month on each side', () => {
    const { chosen } = slider(new Date(2025, 2, 15));

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));

    expect(chosen()).toEqual(['2024-06', '2026-11']);
});

it('stays put at the first month', () => {
    const first = slider(new Date(2024, 4, 1));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(first.chosen()).toEqual([]);
});

it('stays put at the last month, even mid-month', () => {
    const last = slider(new Date(2026, 11, 18, 15, 30));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(last.chosen()).toEqual([]);
});
