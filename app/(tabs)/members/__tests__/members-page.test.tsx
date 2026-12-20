/**
 * What the Members page tells the user, for numbers worked out by
 * computePotBalances (tested against a real database in
 * lib/data/__tests__/member-balances.test.ts).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import MembersPage from '../page';
import { computePotBalances } from '@/lib/data/member-balances';
import type { PayerTotal } from '@/lib/data/repositories/TransactionRepository';
import type { Member } from '@/lib/data/types';

const mockBack = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ back: mockBack }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: { id: 'pot', currency: 'JPY' } }) }));
jest.mock('@/components/sheets/MemberDetailSheet', () => ({ MemberDetailSheet: () => null }));
jest.mock('@/components/sheets/ManageMembersSheet', () => ({ ManageMembersSheet: ({ isOpen }: { isOpen: boolean }) => isOpen && 'add or edit sheet' }));
jest.mock('@/lib/data/hooks/useMembers', () => ({ useMembers: () => ({ members: [] }) }));
const mockHook = jest.fn();
jest.mock('@/lib/data/hooks/useMemberBalances', () => ({ useMemberBalances: () => mockHook() }));

const member = (name: string, overrides: Partial<Member> = {}): Member => ({
    position: 0,
    id: name, account_id: 'pot', name, role: 'member', is_kitty: 0, created_at: '2026-01-01', updated_at: '2026-01-01', ...overrides,
});
const POT = member('Pot', { is_kitty: 1 });
/** Stored in hundredths: ¥1,500 is 150000. */
const row = (who: string, type: string, yen: number, status = 'completed'): PayerTotal => ({ member_id: who, type, status, total: yen * 100 });

function show(members: Member[], totals: PayerTotal[]) {
    const balances = computePotBalances([POT, ...members], totals, 'JPY');
    mockHook.mockReturnValue({ balances, since: '2026-10-01', error: false });
    render(<MembersPage />);
    const buttons = members.map(({ name }) => screen.getByText(name).closest('button')!);
    return {
        pot: screen.getByRole('heading', { name: 'Left in the pot' }).parentElement!.textContent,
        /** Each card as it is read on screen, and as a screen reader says it. */
        cards: buttons.map((card) => [card.textContent, card.getAttribute('aria-label')]),
        /** How much of each card's bar is filled; undefined when there is no bar. */
        bars: buttons.map((card) => card.querySelector<HTMLElement>('[style*="%"]')?.style.width),
        page: () => document.body.textContent!,
        /** Opens "How this is worked out". */
        how: () => {
            expect(document.body.textContent).not.toContain('split equally:');
            fireEvent.click(screen.getByRole('button', { name: 'How this is worked out', expanded: false }));
            expect(screen.getByRole('button', { name: 'How this is worked out', expanded: true })).toBeTruthy();
            return document.querySelector('dl')!.textContent!.replace(/\u00a0/g, ' ');
        },
    };
}

it('says first how much each person has left or needs to put in', () => {
    const { pot, cards, page, how } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 1_000, 'pending_reimbursement'),
        row('Pot', 'EXPENSE', 5_000),
    ]);

    expect(cards).toEqual([
        ['MiMina¥7,000 leftPut in ¥10,000Used ¥3,000', 'Mina has ¥7,000 left: put in ¥10,000, used ¥3,000.'],
        ['KeKenNeeds to put in ¥2,000Put in ¥1,000Used ¥3,000', 'Ken needs to put in ¥2,000: put in ¥1,000, used ¥3,000.'],
    ]);
    // Home's total, and how it follows from the money in the pot.
    expect(pot).toBe('Left in the pot¥4,000¥5,000 in the pot now − ¥1,000 people paid with their own money');
    expect(page()).toContain('2 people, spending split equally');
    expect(page()).toContain('Put in − used = left.');

    const details = how();
    expect(details).toContain('plus what they paid for the pot with their own money. When the pot pays it back, it no longer counts as put in. Not marked as paid back: Ken ¥1,000.');
    expect(details).toContain('Everything spent, split equally: ¥6,000 between 2 people is ¥3,000 each.');
    expect(details).toContain('Someone who joined late is still counted for the whole time, from the first entry on 1 Oct 2026.');
    expect(details).toContain('The pot has ¥5,000 now, but ¥1,000 that people paid with their own money is not marked as paid back, so it is taken off.');
    expect(details).toContain('What people have left, minus what people need to put in, adds up to ¥5,000.');
    expect(details).not.toContain('divide evenly');
    expect(details).not.toContain('completed');
    expect(details).not.toContain('removed');
});

it('explains why an expense that was paid back is not in "Put in"', () => {
    const { pot, cards, how } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 4_000, 'reimbursed'),
    ]);

    expect(cards[1][0]).toBe('KeKenNeeds to put in ¥2,000Put in ¥0Used ¥2,000');
    expect(pot).toBe('Left in the pot¥6,000');
    const details = how();
    expect(details).toContain('with their own money. When the pot pays it back, it no longer counts as put in.');
    expect(details).not.toContain('marked');
});

it('fills the bar by how much of what they put in is used', () => {
    const { bars } = show([member('Mina'), member('Ken'), member('Noor'), member('Aya', { deleted_at: '2026-11-01' }), member('Ben')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'DEPOSIT', 4_000),
        row('Noor', 'DEPOSIT', 1_000),
        row('Aya', 'DEPOSIT', 500),
        row('Pot', 'EXPENSE', 5_000),
    ]);
    expect(bars).toEqual(['10%', '25%', '100%', '100%', '100%']);
});

it('leaves the bar empty when nothing is used, and shows none without amounts', () => {
    const { bars } = show([member('Mina'), member('Ken')], [row('Mina', 'DEPOSIT', 10_000)]);
    expect(bars).toEqual(['0%', undefined]);
});

it('uses no accounting words', () => {
    const { page, how } = show([member('Mina'), member('Ken'), member('Noor')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 2_500),
        row('Pot', 'EXPENSE', 5_000),
    ]);
    how();
    expect(page()).not.toMatch(/\b(fair|balances?|ahead|owes?|owed|even|pocket|rounding|reimburse|cash)\b/i);
});

it('says who used a little more when the spending does not divide evenly', () => {
    const { how } = show([member('Mina'), member('Ken'), member('Noor', { created_at: '2026-02-01' })], [row('Pot', 'EXPENSE', 5_000)]);

    expect(how()).toContain('¥5,000 between 3 people is ¥1,666 each. It does not divide evenly, so some used a little more: Ken ¥1, Mina ¥1.');
});

it('does not say that money marked completed is still to be paid back', () => {
    const { pot, how } = show([member('Mina'), member('Ken')], [row('Mina', 'DEPOSIT', 5_000), row('Ken', 'EXPENSE', 8_000)]);

    expect(pot).toBe(
        'Left in the pot-¥3,000People paid more with their own money than the pot has now.' +
        '¥5,000 in the pot now − ¥8,000 people paid with their own money'
    );
    expect(how()).toContain('The pot has ¥5,000 now, but ¥8,000 that people paid with their own money is not marked as paid back');
});

it('says when member-paid money is marked completed, and how to correct it', () => {
    const { pot, how } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 2_500),
        row('Ken', 'EXPENSE', 1_000, 'pending_reimbursement'),
    ]);

    expect(pot).toBe('Left in the pot¥6,500¥10,000 in the pot now − ¥3,500 people paid with their own money');
    expect(how()).toContain(
        '¥2,500 that people paid with their own money is marked completed. The app cannot tell if the pot already paid it ' +
        'back, so it counts as not paid back. If it was paid back, open the entry in Transactions and set Paid by to The Pot.'
    );
});

it('shows a removed person who still has entries, and money not put in by a person', () => {
    const { pot, cards, how } = show([member('Mina'), member('Ken', { deleted_at: '2026-11-01' })], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Pot', 'DEPOSIT', 2_000),
        row('Ken', 'EXPENSE', 4_000, 'reimbursed'),
    ]);

    expect(cards[1]).toEqual([
        'KeKenUsed ¥2,000 more than they put inNo longer in this potPut in ¥0Used ¥2,000',
        'Ken, no longer in this pot, used ¥2,000 more than they put in: put in ¥0, used ¥2,000.',
    ]);
    expect(pot).toBe('Left in the pot¥8,000');
    const details = how();
    expect(details).toContain(
        'What people have left, minus how much more some used than they put in, adds up to ¥6,000. Another ¥2,000 was put in by The Pot, not by a person.'
    );
    expect(details).toContain('Someone who was removed but has entries here is still counted equally in everything spent, also after they left.');
    expect(document.body.textContent).not.toMatch(/needs? to put in/i);
});

it('says so when someone has nothing left and nothing to put in', () => {
    const { pot, cards } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 3_000),
        row('Ken', 'DEPOSIT', 3_000),
        row('Pot', 'EXPENSE', 6_000),
    ]);

    expect(cards[1]).toEqual(['KeKen¥0 left, nothing to put inPut in ¥3,000Used ¥3,000', 'Ken has ¥0 left and nothing to put in: put in ¥3,000, used ¥3,000.']);
    expect(pot).toBe('Left in the pot¥0');
});

it('in a pot with no entries says nothing is put in yet, and how to start', () => {
    const { pot, cards, page } = show([member('Mina'), member('Ken')], []);

    expect(cards).toEqual([['MiMinaNothing put in yet', 'Mina has put in nothing yet.'], ['KeKenNothing put in yet', 'Ken has put in nothing yet.']]);
    expect(pot).toBe('Left in the pot¥0');
    expect(page()).toContain('No entries yet. Use Add Funds or Expense on Home to start.');
    expect(screen.queryByRole('button', { name: 'How this is worked out' })).toBeNull();
});

it('does not speak of splitting when there is one person', () => {
    const { page, how } = show([member('Mina')], [row('Mina', 'DEPOSIT', 5_000), row('Pot', 'EXPENSE', 1_000)]);

    expect(how()).toContain('Everything spent: ¥1,000.');
    expect(page()).toContain('1 person');
    expect(page()).not.toMatch(/split|joined late/i);
});

it('says why a pot is below zero', () => {
    const spentTooMuch = show([member('Mina')], [row('Mina', 'DEPOSIT', 1_000), row('Pot', 'EXPENSE', 5_000)]);
    expect(spentTooMuch.pot).toBe('Left in the pot-¥4,000More was used than put in.');
});

it('says when people paid more themselves than the pot has', () => {
    const { pot } = show([member('Mina')], [row('Mina', 'DEPOSIT', 1_000), row('Mina', 'EXPENSE', 5_000, 'pending_reimbursement')]);
    expect(pot).toBe('Left in the pot-¥4,000People paid more with their own money than the pot has now.¥1,000 in the pot now − ¥5,000 people paid with their own money');
});

it('counts less than half a yen as nothing', () => {
    // ¥0.40 left from before the pot switched to yen.
    const { pot, cards, page, how } = show([member('Mina')], [row('Pot', 'EXPENSE', 0.4)]);

    expect(pot).toBe('Left in the pot¥0');
    expect(cards[0][0]).toBe('MiMinaNothing put in yet');
    expect(how()).not.toContain('divide evenly');
    expect(page()).not.toContain('-¥0');
});

it('shows a spinner while a pot loads, and an error only when loading failed', () => {
    const message = 'The members could not be loaded. Try again in a moment.';
    mockHook.mockReturnValue({ balances: null, since: null, error: false });
    const { rerender } = render(<MembersPage />);
    expect(screen.queryByText(message)).toBeNull();

    mockHook.mockReturnValue({ balances: null, since: null, error: true });
    rerender(<MembersPage />);
    expect(screen.queryByText(message)).not.toBeNull();
});

it('goes back with the arrow, also when the members could not be loaded', () => {
    mockHook.mockReturnValue({ balances: null, since: null, error: true });
    render(<MembersPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
});

it.each([
    ['Add or Edit', 'Left in the pot', [member('Mina')]],
    ['Add Members', 'No members yet', []],
])('"%s" opens the sheet to add, rename and remove people', (button, onPage, members) => {
    mockHook.mockReturnValue({ balances: computePotBalances([POT, ...members], [], 'JPY'), since: null, error: false });
    render(<MembersPage />);
    expect(screen.getByText(onPage)).toBeTruthy();
    expect(document.body.textContent).not.toContain('add or edit sheet');
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(document.body.textContent).toContain('add or edit sheet');
});
