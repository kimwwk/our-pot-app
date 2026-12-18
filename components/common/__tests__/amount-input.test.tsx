/**
 * Typing an amount follows the pot's currency: yen and won have no decimal
 * point, two-decimal currencies stop after two decimals, and what is typed is
 * shown grouped with the currency's symbol.
 */
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { AmountInputOverlay } from '../AmountInputOverlay';
import { AmountHero, formatDisplayAmount } from '../sheet/AmountHero';

function Numpad({ currency }: { currency: string }) {
    const [amount, setAmount] = useState('');
    return (
        <>
            <AmountHero amount={amount} currency={currency} onTap={() => {}} />
            <AmountInputOverlay isOpen onClose={() => {}} amount={amount} onAmountChange={setAmount} currency={currency} />
        </>
    );
}

function type(keys: string) {
    for (const key of keys) fireEvent.click(screen.getByRole('button', { name: key }));
}

/** The amount shown in the hero, symbol included. */
function shown() {
    return screen.getAllByRole('button')[0].textContent;
}

describe('typing an amount', () => {
    it('in yen has no decimal point key and shows whole yen', () => {
        render(<Numpad currency="JPY" />);
        expect(screen.queryByRole('button', { name: '.' })).toBeNull();
        type('98765432');
        expect(shown()).toBe('¥98,765,432');
    });

    it('in pounds stops after two decimals', () => {
        render(<Numpad currency="GBP" />);
        type('12.345');
        expect(shown()).toBe('£12.34');
    });

    it('stops at ten whole digits', () => {
        render(<Numpad currency="JPY" />);
        type('123456789012');
        expect(shown()).toBe('¥1,234,567,890');
    });
});

describe('formatDisplayAmount', () => {
    it.each([
        ['', 2, '0.00'],
        ['', 0, '0'],
        ['100', 2, '100.00'],
        ['100.5', 2, '100.50'],
        ['0.', 2, '0.'],
        ['98765432', 2, '98,765,432.00'],
        ['98765432', 0, '98,765,432'],
        ['1234567890', 0, '1,234,567,890'],
    ])('"%s" with %i decimals shows "%s"', (typed, decimals, display) => {
        expect(formatDisplayAmount(typed, decimals)).toBe(display);
    });
});
