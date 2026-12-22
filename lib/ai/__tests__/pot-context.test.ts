import { potContextBody } from '../pot-context';

describe('potContextBody', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it("sends the pot's currency and the phone's local date", () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 11, 18, 23, 30));
        expect(potContextBody({ currency: 'JPY' })).toEqual({ potContext: { currency: 'JPY', today: '2026-12-18' } });
    });

    it('uses the local date just after midnight', () => {
        jest.useFakeTimers().setSystemTime(new Date(2027, 0, 1, 0, 5));
        expect(potContextBody({ currency: 'GBP' })).toEqual({ potContext: { currency: 'GBP', today: '2027-01-01' } });
    });

    it('sends nothing before a pot is loaded', () => {
        expect(potContextBody(null)).toEqual({});
    });
});
