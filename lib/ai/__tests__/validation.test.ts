import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { executeUpdateTransactionChangeRequest } from '../tools/tool-executors';
import { validateAndConvertAmount, validateTransactionProposal } from '../validation';
import { getTodayDateString } from '@/lib/utils';

describe('validateAndConvertAmount', () => {
    it('stores two-decimal amounts in hundredths', () => {
        expect(validateAndConvertAmount(42.5)).toBe(4250);
        expect(validateAndConvertAmount(42.5, 'GBP')).toBe(4250);
        expect(validateAndConvertAmount(19.99, 'CHF')).toBe(1999);
        expect(validateAndConvertAmount(12345678.9, 'EUR')).toBe(1234567890);
    });

    it('stores whole yen in hundredths too', () => {
        expect(validateAndConvertAmount(1500, 'JPY')).toBe(150000);
        expect(validateAndConvertAmount(98765432, 'JPY')).toBe(9876543200);
        expect(validateAndConvertAmount(50000, 'KRW')).toBe(5000000);
    });

    it('rejects yen and won with decimals, so the AI corrects them', () => {
        expect(() => validateAndConvertAmount(1500.5, 'JPY')).toThrow('JPY amounts must be whole numbers');
        expect(() => validateAndConvertAmount(0.5, 'KRW')).toThrow('KRW amounts must be whole numbers');
    });

    it('rejects more than two decimals', () => {
        expect(() => validateAndConvertAmount(42.555)).toThrow('Amount cannot have more than 2 decimal places');
        expect(() => validateAndConvertAmount(1.001, 'USD')).toThrow('Amount cannot have more than 2 decimal places');
    });

    it('rejects zero and negative amounts', () => {
        expect(() => validateAndConvertAmount(0, 'JPY')).toThrow('Amount must be positive');
        expect(() => validateAndConvertAmount(-1500, 'JPY')).toThrow('Amount must be positive');
    });
});

describe('validateTransactionProposal', () => {
    const proposal = (amount: number) => ({ type: 'EXPENSE', amount, description: 'Konbini', categoryId: 'cat-1' });

    it('converts the amount with the pot currency', () => {
        expect(validateTransactionProposal(proposal(1500), 'JPY')).toMatchObject({ valid: true, converted: { amount: 150000 } });
        expect(validateTransactionProposal(proposal(15.5))).toMatchObject({ valid: true, converted: { amount: 1550 } });
    });

    it.each(['2026-3-02', '2026-02-30', 'yesterday'])('refuses the date %j', (date) => {
        expect(validateTransactionProposal({ ...proposal(15), date })).toMatchObject({
            valid: false,
            errors: [{ error: 'BUSINESS_RULE_VIOLATION', message: expect.stringContaining('YYYY-MM-DD') }],
        });
    });

    it('takes an empty date as no date, which means today', () => {
        expect(validateTransactionProposal({ ...proposal(15), date: '' })).toMatchObject({ valid: true, converted: { date: undefined } });
    });

    it('accepts a real past date, and no date at all (today)', () => {
        expect(validateTransactionProposal({ ...proposal(15), date: '2026-03-02' })).toMatchObject({ valid: true, converted: { date: '2026-03-02' } });
        expect(validateTransactionProposal(proposal(15))).toMatchObject({ valid: true });
    });

    it('explains why a fractional yen amount is refused', () => {
        expect(validateTransactionProposal(proposal(15.5), 'JPY')).toEqual({
            valid: false,
            errors: [{ error: 'BUSINESS_RULE_VIOLATION', message: 'JPY amounts must be whole numbers' }],
        });
    });
});

describe('an AI update to the amount of a yen transaction', () => {
    // The update executor doesn't read the database.
    const db = {} as SQLiteDBConnection;

    it('stores a whole-yen amount in hundredths', async () => {
        const result = await executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', amount: 1600 }, 'JPY');
        expect(result).toMatchObject({ success: true, enrichedToolInput: { transactionId: 'tx-1', amount: 160000 } });
    });

    it('refuses a yen amount with decimals', async () => {
        await expect(
            executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', amount: 1600.5 }, 'JPY'),
        ).rejects.toThrow('JPY amounts must be whole numbers');
    });

    it('keeps two decimals for a pot without a currency given', async () => {
        const result = await executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', amount: 16.5 });
        expect(result).toMatchObject({ success: true, enrichedToolInput: { amount: 1650 } });
    });
});

describe('an AI update to the date of a transaction', () => {
    const db = {} as SQLiteDBConnection;

    it.each(['', '2026-3-02', '2026-02-30'])('refuses %j', async (date) => {
        await expect(
            executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', date }),
        ).rejects.toThrow('YYYY-MM-DD');
    });

    it('accepts a real past date', async () => {
        const result = await executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', date: '2026-03-02' });
        expect(result).toMatchObject({ success: true, enrichedToolInput: { date: '2026-03-02' } });
    });

    it('tells the AI to send today\'s date for today, since leaving the date out keeps the old one', async () => {
        const today = getTodayDateString();
        const refused = executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', date: 'today' });

        await expect(refused).rejects.toThrow(`for today, send "${today}"`);
        await expect(refused).rejects.not.toThrow(/leave it out/i);
    });

    describe('in the future', () => {
        beforeEach(() => {
            jest.useFakeTimers({ now: new Date(2026, 11, 18, 23, 59, 59) });
        });
        afterEach(() => {
            jest.useRealTimers();
        });

        it('refuses tomorrow, as create does', async () => {
            await expect(
                executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', date: '2026-12-19' }),
            ).rejects.toThrow('Transaction date cannot be in the future');
            expect(validateTransactionProposal({ type: 'EXPENSE', amount: 5, description: 'Milk', categoryId: 'cat-1', date: '2026-12-19' }))
                .toMatchObject({ valid: false, errors: [{ message: 'Transaction date cannot be in the future' }] });
        });

        it('accepts today, a second before midnight', async () => {
            const result = await executeUpdateTransactionChangeRequest(db, 'pot-1', { transactionId: 'tx-1', date: '2026-12-18' });
            expect(result).toMatchObject({ success: true, enrichedToolInput: { date: '2026-12-18' } });
        });
    });
});
