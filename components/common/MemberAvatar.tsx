import { createLucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { Member } from "@/lib/data/types"

/** The Pot: the app icon's cat looking out of its pot, drawn like the other icons. */
const CatInPot = createLucideIcon("cat-in-pot", [
    ["path", { d: "M2.5 13.5h19", key: "rim" }],
    ["path", { d: "M4.5 13.5c-.7 4.2 1.6 7.5 5.2 7.5h4.6c3.6 0 5.9-3.3 5.2-7.5", key: "pot" }],
    ["path", { d: "M7 13.5V4.3l3.1 2.5a8 8 0 0 1 3.8 0L17 4.3v9.2", key: "head" }],
    ["path", { d: "M10 10.2h.01", key: "left-eye" }],
    ["path", { d: "M14 10.2h.01", key: "right-eye" }],
])

// People differ in colour and in shape, so colour is never the only difference.
// 8 colours and 7 shapes: the pair first repeats with the 57th person.
// A person's look is their place in these two lists. Changing the order or the
// length of either one gives everybody a new look, so leave both as they are.
const COLOURS = [
    "text-sky-800 dark:text-sky-300",
    "text-orange-800 dark:text-orange-300",
    "text-pink-800 dark:text-pink-300",
    "text-teal-800 dark:text-teal-300",
    "text-violet-800 dark:text-violet-300",
    "text-yellow-800 dark:text-yellow-300",
    "text-rose-800 dark:text-rose-300",
    "text-slate-600 dark:text-slate-300",
]

/** Outlines in a 48 x 48 box. */
const SHAPES = [
    // circle
    "M24 3a21 21 0 1 1 0 42a21 21 0 1 1 0-42Z",
    // scallop
    "M24 2C27 2 27.7 4.9 30.6 6C33.4 7 35.8 5.2 38.1 7.1C40.5 9.1 39.1 11.8 40.6 14.4C42.1 17 45.1 17.2 45.7 20.2C46.2 23.2 43.4 24.4 42.9 27.3C42.4 30.3 44.6 32.4 43.1 35C41.5 37.6 38.7 36.8 36.3 38.7C34 40.6 34.4 43.6 31.5 44.7C28.7 45.7 27 43.2 24 43.2C21 43.2 19.3 45.7 16.5 44.7C13.6 43.6 14 40.6 11.7 38.7C9.3 36.8 6.5 37.6 4.9 35C3.4 32.4 5.6 30.3 5.1 27.3C4.6 24.4 1.8 23.2 2.3 20.2C2.9 17.2 5.9 17 7.4 14.4C8.9 11.8 7.5 9.1 9.9 7.1C12.2 5.2 14.6 7 17.4 6C20.3 4.9 21 2 24 2Z",
    // hexagon
    "M17.9 4Q24 .5 30.1 4L38.3 8.8Q44.4 12.3 44.4 19.3V28.8Q44.4 35.8 38.3 39.3L30.1 44Q24 47.5 17.9 44L9.7 39.3Q3.6 35.8 3.6 28.8V19.3Q3.6 12.3 9.7 8.8Z",
    // leaf
    "M24 3A21 21 0 0 1 45 24V38.5A6.5 6.5 0 0 1 38.5 45H24A21 21 0 0 1 24 3Z",
    // clover
    "M24 6.2C27.5 3 34 2.3 38.3 5.5C43.6 9.5 44.6 16.5 41.8 24C44.6 31.5 43.6 38.5 38.3 42.5C34 45.7 27.5 45 24 41.8C20.5 45 14 45.7 9.7 42.5C4.4 38.5 3.4 31.5 6.2 24C3.4 16.5 4.4 9.5 9.7 5.5C14 2.3 20.5 3 24 6.2Z",
    // diamond
    "M15.8 6.7Q24-1.5 32.2 6.7L41.3 15.8Q49.5 24 41.3 32.2L32.2 41.3Q24 49.5 15.8 41.3L6.7 32.2Q-1.5 24 6.7 15.8Z",
    // arch
    "M24 3.5A19.5 19.5 0 0 1 43.5 23V38A6.5 6.5 0 0 1 37 44.5H11A6.5 6.5 0 0 1 4.5 38V23A19.5 19.5 0 0 1 24 3.5Z",
]

/** Chinese, Japanese and Korean characters. */
const CJK = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u

const segmenter = new Intl.Segmenter()
/** What a reader sees as separate characters: 👩‍🚀 and 🇯🇵 are one each. */
const characters = (text: string) => Array.from(segmenter.segment(text), ({ segment }) => segment)

/**
 * Two letters for a name: "Mina" → "Mi", "Mary Ann" → "MA". A Chinese, Japanese
 * or Korean name gives its last two characters, because the first is the family
 * name that a household shares: "王小明" → "小明".
 */
export function memberLetters(name: string): string {
    const words = name.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)
    // A name with no letters, such as an emoji, shows its first character.
    if (!words) return characters(name.trim())[0] ?? "?"
    const [first, second = ""] = characters(words[0])
    if (CJK.test(first)) return characters(words.join("")).filter((character) => CJK.test(character)).slice(-2).join("")
    return first.toUpperCase() + (words.length > 1 ? characters(words[1])[0].toUpperCase() : second)
}

interface MemberAvatarProps {
    member: Pick<Member, "name" | "is_kitty" | "position">
    size?: number
    className?: string
}

/**
 * The Pot, or a person's letters in their own colour and shape. Nothing is
 * stored for this: the look follows from `position`, the order in which people
 * were added to the pot. Decorative: the name is always written next to it.
 */
export function MemberAvatar({ member, size = 40, className }: MemberAvatarProps) {
    if (member.is_kitty) {
        return (
            <span
                aria-hidden="true"
                className={cn("inline-flex shrink-0 items-center justify-center bg-primary text-primary-foreground", className)}
                style={{ width: size, height: size, borderRadius: size * 0.3 }}
            >
                <CatInPot size={Math.round(size * 0.66)} strokeWidth={2} />
            </span>
        )
    }

    const { position } = member
    const letters = memberLetters(member.name)
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 48 48"
            width={size}
            height={size}
            className={cn("shrink-0", COLOURS[position % COLOURS.length], className)}
        >
            <path
                d={SHAPES[position % SHAPES.length]}
                fill="currentColor"
                fillOpacity={0.16}
                stroke="currentColor"
                strokeWidth={2.2}
            />
            <text
                x={24}
                y={24}
                textAnchor="middle"
                dominantBaseline="central"
                fill="currentColor"
                // Two of these are as wide as three or four other letters.
                className={cn("font-extrabold tracking-tight", CJK.test(letters) ? "text-[15px]" : "text-[18px]")}
            >
                {letters}
            </text>
        </svg>
    )
}
