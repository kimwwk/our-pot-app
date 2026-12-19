import { render } from '@testing-library/react';
import { CategoryIcon, PotIcon } from '../IconTile';
import { MemberAvatar, memberLetters } from '../MemberAvatar';

const html = (element: React.ReactElement) => render(element).container.innerHTML;

describe('CategoryIcon and PotIcon', () => {
    it.each(['lucide:house', 'lucide:unknown', '🏠', 'shopping_cart', '🍺 beer', 'lucide:🍺', null, undefined])('draw an icon and no text for %p', (stored) => {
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

    // Changing any of these gives people who already have a look another one.
    it.each([
        [0, 'sky', 'circle', 'M24 3a21 21 0 1 1 0 42a21 21 0 1 1 0-42Z'],
        [1, 'orange', 'scallop', 'M24 2C27 2 27.7 4.9 30.6 6C'],
        [2, 'pink', 'hexagon', 'M17.9 4Q24 .5 30.1 4L'],
        [3, 'teal', 'leaf', 'M24 3A21 21 0 0 1 45 24V38.5'],
        [4, 'violet', 'clover', 'M24 6.2C27.5 3 34 2.3 38.3 5.5C'],
        [5, 'yellow', 'diamond', 'M15.8 6.7Q24-1.5 32.2 6.7L'],
        [6, 'rose', 'arch', 'M24 3.5A19.5 19.5 0 0 1 43.5 23V38'],
        [7, 'slate', 'circle', 'M24 3a21 21 0 1 1 0 42a21 21 0 1 1 0-42Z'],
        [8, 'sky', 'scallop', 'M24 2C27 2 27.7 4.9 30.6 6C'],
    ])('keeps the look of person %i: %s %s', (position, colour, _shape, outline) => {
        expect(look(position).colour).toContain(` text-${colour}-`);
        expect(look(position).shape!.startsWith(outline)).toBe(true);
    });

    it('gives nobody among 56 people the look of someone else', () => {
        const looks = Array.from({ length: 56 }, (_, position) => JSON.stringify(look(position)));
        expect(new Set(looks).size).toBe(56);
    });

    it('gives The Pot its own look, whatever its name', () => {
        const pot = html(<MemberAvatar member={{ name: 'The Pot', is_kitty: 1, position: 0 }} />);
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
        // Chinese, Japanese and Korean: the last two, because a family shares the first.
        ['王小明', '小明'],
        ['王美', '王美'],
        ['明', '明'],
        ['歐陽小明', '小明'],
        ['田中 太郎', '太郎'],
        ['佐々木', '々木'],
        ['ひなた', 'なた'],
        ['マリー', 'リー'],
        ['김민준', '민준'],
        ['김민준'.normalize('NFD'), '민준'.normalize('NFD')],
        ['小明 Ming', '小明'],
        ['👩 Mum', 'Mu'],
        ['🐻', '🐻'],
        ['❤️', '❤️'],
        ['👩‍🚀', '👩‍🚀'],
        ['👨‍👩‍👧 🐕', '👨‍👩‍👧'],
        ['🇯🇵', '🇯🇵'],
        ['1️⃣', '1️⃣'],
        ['', '?'],
    ])('writes %p as %p', (name, letters) => {
        expect(memberLetters(name)).toBe(letters);
    });
});
