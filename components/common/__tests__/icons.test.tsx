import { render } from '@testing-library/react';
import { CategoryIcon, PotIcon } from '../IconTile';
import { MemberAvatar, memberLetters } from '../MemberAvatar';

const html = (element: React.ReactElement) => render(element).container.innerHTML;

describe('CategoryIcon and PotIcon', () => {
    it.each(['lucide:house', 'lucide:unknown', '🏠', 'shopping_cart', null, undefined])('draw an icon and no text for %p', (stored) => {
        for (const element of [<CategoryIcon key="c" icon={stored} />, <PotIcon key="p" icon={stored} />]) {
            const { container } = render(element);
            expect(container.querySelector('svg')).not.toBeNull();
            expect(container.textContent).toBe('');
        }
    });

    it('show an emoji that is not in the set as it is, on the colour the category has', () => {
        const { container } = render(<CategoryIcon icon="🧸" color="#ec4899" />);
        expect(container.textContent).toBe('🧸');
        expect((container.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgba(236, 72, 153, 0.125)');
    });
});

describe('MemberAvatar', () => {
    const person = (name: string, position: number) => ({ name, is_kitty: 0 as const, position });
    /** Colour and shape of an avatar, without its letters. */
    const look = (position: number) => {
        const { container } = render(<MemberAvatar member={person('Mina', position)} />);
        return {
            colour: container.querySelector('svg')!.getAttribute('class'),
            shape: container.querySelector('path')!.getAttribute('d'),
        };
    };

    it('gives the first 7 people a different colour and a different shape each', () => {
        const looks = Array.from({ length: 7 }, (_, position) => look(position));
        expect(new Set(looks.map((l) => l.colour)).size).toBe(7);
        expect(new Set(looks.map((l) => l.shape)).size).toBe(7);
    });

    it('gives nobody among 56 people the look of someone else', () => {
        const looks = Array.from({ length: 56 }, (_, position) => JSON.stringify(look(position)));
        expect(new Set(looks).size).toBe(56);
    });

    it('gives The Pot its own look, whatever its name', () => {
        const pot = html(<MemberAvatar member={{ name: 'The Pot', is_kitty: 1 }} />);
        expect(pot).toContain('bg-primary');
        expect(pot).not.toContain('<text');
        expect(html(<MemberAvatar member={person('The Pot', 0)} />)).not.toContain('bg-primary');
    });

    it.each([
        ['Mina', 'Mi'],
        ['ken', 'Ke'],
        ['Mary Ann', 'MA'],
        ['  Jo  ', 'Jo'],
        ['J', 'J'],
        ['Élodie', 'Él'],
        ["O'Brien", 'OB'],
        ['陳大文', '陳'],
        ['ひなた', 'ひ'],
        ['👩 Mum', 'Mu'],
        ['🐻', '🐻'],
        ['', '?'],
    ])('writes %p as %p', (name, letters) => {
        expect(memberLetters(name)).toBe(letters);
    });
});
