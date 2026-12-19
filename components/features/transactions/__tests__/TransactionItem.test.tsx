/** A row in the list of transactions, as a screen reader gets it. */
import { render, screen } from '@testing-library/react';
import { TransactionItem } from '../TransactionItem';
import type { Category, Member, Transaction } from '@/lib/data/types';

const STAMPS = { created_at: '2026-12-01', updated_at: '2026-12-01' };
const ken: Member = { id: 'ken', account_id: 'pot', name: 'Ken', role: 'member', is_kitty: 0, position: 0, ...STAMPS };
const transaction: Transaction = {
    id: 't', account_id: 'pot', member_id: 'ken', type: 'EXPENSE', amount: 240000, description: 'Ramen Ichiban',
    date: '2026-12-01', status: 'completed', ...STAMPS,
};

// The row writes the shop, the person, the date and the amount, but not the category.
it.each(['🍽️', 'lucide:utensils', '🍜', undefined])('names the category on its icon, stored as %p', (icon) => {
    const category: Category = { id: 'c', account_id: 'pot', name: 'Dining Out', icon, ...STAMPS };
    render(<TransactionItem transaction={transaction} category={category} member={ken} />);
    screen.getByRole('img', { name: 'Dining Out' });
});

it('gives no second name to the person, who is written in the row', () => {
    render(<TransactionItem transaction={{ ...transaction, type: 'DEPOSIT' }} member={ken} />);
    screen.getByText('Ken');
    expect(screen.queryByRole('img')).toBeNull();
});
