import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { executeUpdateTransactionChangeRequest } from '../tools/tool-executors';
import { validateAndConvertAmount, validateTransactionProposal } from '../validation';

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

    it.each(['', '2026-3-02', '2026-02-30', 'yesterday'])('refuses the date %j', (date) => {
        expect(validateTransactionProposal({ ...proposal(15), date })).toMatchObject({
            valid: false,
            errors: [{ error: 'BUSINESS_RULE_VIOLATION', message: expect.stringContaining('YYYY-MM-DD') }],
        });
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
});
