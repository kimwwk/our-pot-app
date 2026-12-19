/**
 * What the Members tab tells the user, for numbers worked out by
 * computePotBalances (tested against a real database in
 * lib/data/__tests__/member-balances.test.ts).
 */
import { render, screen } from '@testing-library/react';
import MembersPage from '../page';
import { computePotBalances } from '@/lib/data/member-balances';
import type { PayerTotal } from '@/lib/data/repositories/TransactionRepository';
import type { Member } from '@/lib/data/types';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/lib/data/contexts/AccountContext', () => ({ useAccount: () => ({ account: { id: 'pot', currency: 'JPY' } }) }));
jest.mock('@/components/sheets/MemberDetailSheet', () => ({ MemberDetailSheet: () => null }));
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
    const page = document.body.textContent!;
    return { page, summary: screen.getByRole('heading', { name: 'Who owes whom' }).parentElement!.textContent! };
}

it('says who owes whom, and that everyone shares all spending equally', () => {
    const { page, summary } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 1_000, 'pending_reimbursement'),
        row('Pot', 'EXPENSE', 5_000),
    ]);

    expect(page).toContain('All entries since 1 Oct 2026');
    expect(summary).toContain('Ken owes the pot¥2,000');
    expect(summary).toContain('The pot owes Mina¥7,000');
    expect(summary).toContain('All balances together = ¥5,000, the cash in the pot.');
    expect(summary).toContain('Everyone shares all spending equally, including from before they joined.');
    expect(summary).toContain('Home shows ¥4,000: the cash less ¥1,000 members paid themselves that is not marked as paid back.');
    expect(summary).not.toContain('marked completed');
    expect(page.match(/own pocket/g)).toHaveLength(1);
});

it('says when member-paid money is marked completed, and how to correct it', () => {
    const { summary } = show([member('Mina'), member('Ken')], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Ken', 'EXPENSE', 2_500),
        row('Ken', 'EXPENSE', 1_000, 'pending_reimbursement'),
    ]);

    expect(summary).toContain(
        '¥2,500 that members paid is marked completed, so it counts as their own money. ' +
        'If the pot already paid it back, edit the expense and set Paid by to The Pot.'
    );
    expect(summary).toContain('Home shows ¥6,500: the cash less ¥3,500 members paid themselves');
});

it('shows a removed member who still has entries, and deposits not from a member', () => {
    const { page, summary } = show([member('Mina'), member('Ken', { deleted_at: '2026-11-01' })], [
        row('Mina', 'DEPOSIT', 10_000),
        row('Pot', 'DEPOSIT', 2_000),
        row('Ken', 'EXPENSE', 4_000, 'reimbursed'),
    ]);

    expect(page).toContain('KenShare 1/2 · removed');
    expect(summary).toContain('Ken owes the pot¥2,000');
    expect(summary).toContain('Deposits not from a member¥2,000');
    expect(summary).toContain('All balances together, plus ¥2,000 not from a member, = ¥8,000, the cash in the pot.');
});

it('counts less than half a yen as even', () => {
    // ¥0.40 left from before the pot switched to yen.
    const { page, summary } = show([member('Mina')], [row('Pot', 'EXPENSE', 0.4)]);

    expect(summary).toContain('Everyone is even.');
    expect(page).toContain('Even');
    expect(page).not.toContain('owes the pot');
    expect(page).not.toContain('-¥0');
    expect(page).not.toContain('rounding');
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
