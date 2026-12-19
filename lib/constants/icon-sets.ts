import {
    Baby, BookOpen, Building2, Car, CircleEllipsis, Clapperboard, Coffee, Coins, Droplet, Fuel, Gamepad2, Gift, GraduationCap,
    Heart, HeartPulse, House, HouseHeart, PartyPopper, PawPrint, PiggyBank, Plane, Popcorn, Repeat,
    Scissors, Shield, Shirt, ShoppingCart, Sofa, SprayCan, Target, TrainFront, TreePalm, Users,
    Utensils, Volleyball, Wifi, Wrench, Zap, type LucideIcon,
} from "lucide-react";

/**
 * The icons a category or a pot can have. They are compiled into the app.
 *
 * A choice is stored as `lucide:<name>` in the column that used to hold an
 * emoji (`categories.icon`, `accounts.emoji`). Rows that still hold an emoji
 * from the old pickers are shown with the matching icon and are not rewritten.
 */
export interface IconFamily {
    /** Tint and line colour, readable on the dark and the light cards. */
    className: string;
    /** Saved as a category's `color` when one of the family's icons is picked. */
    color: string;
}

const FOOD: IconFamily = { className: "bg-green-500/16 text-green-700 dark:text-green-400", color: "#22c55e" };
const HOME: IconFamily = { className: "bg-amber-500/16 text-amber-700 dark:text-amber-400", color: "#f59e0b" };
const BILLS: IconFamily = { className: "bg-indigo-400/18 text-indigo-700 dark:text-indigo-300", color: "#818cf8" };
const GETTING_AROUND: IconFamily = { className: "bg-blue-500/18 text-sky-700 dark:text-sky-300", color: "#3b82f6" };
const FAMILY: IconFamily = { className: "bg-pink-500/16 text-pink-700 dark:text-pink-300", color: "#ec4899" };
const HEALTH: IconFamily = { className: "bg-rose-500/16 text-rose-700 dark:text-rose-300", color: "#f43f5e" };
const LIFESTYLE: IconFamily = { className: "bg-violet-400/18 text-violet-700 dark:text-violet-300", color: "#a78bfa" };
const ADMIN: IconFamily = { className: "bg-teal-500/18 text-teal-700 dark:text-teal-300", color: "#14b8a6" };
const OTHER: IconFamily = { className: "bg-slate-400/16 text-slate-600 dark:text-slate-300", color: "#94a3b8" };
/** Pots only: money put aside, in the green of the food family. */
const SAVING = FOOD;

export interface IconChoice {
    /** What is stored: `lucide:<name>`. */
    value: string;
    label: string;
    Icon: LucideIcon;
    family: IconFamily;
}

const PREFIX = "lucide:";

function choice(name: string, label: string, Icon: LucideIcon, family: IconFamily): IconChoice {
    return { value: `${PREFIX}${name}`, label, Icon, family };
}

export const CATEGORY_ICONS: IconChoice[] = [
    choice("shopping-cart", "Groceries", ShoppingCart, FOOD),
    choice("utensils", "Dining out", Utensils, FOOD),
    choice("coffee", "Café & snacks", Coffee, FOOD),
    choice("house", "Rent & home", House, HOME),
    choice("spray-can", "Household", SprayCan, HOME),
    choice("sofa", "Furniture", Sofa, HOME),
    choice("wrench", "Repairs", Wrench, HOME),
    choice("zap", "Electricity", Zap, BILLS),
    choice("droplet", "Water & gas", Droplet, BILLS),
    choice("wifi", "Internet & phone", Wifi, BILLS),
    // The soft hyphen (\u00AD) is where the word breaks when it does not fit on a narrow phone.
    choice("repeat", "Subscrip\u00ADtions", Repeat, BILLS),
    choice("train-front", "Transport", TrainFront, GETTING_AROUND),
    choice("fuel", "Car & fuel", Fuel, GETTING_AROUND),
    choice("plane", "Travel", Plane, GETTING_AROUND),
    choice("baby", "Kids", Baby, FAMILY),
    choice("paw-print", "Pets", PawPrint, FAMILY),
    choice("gift", "Gifts", Gift, FAMILY),
    choice("heart-pulse", "Health", HeartPulse, HEALTH),
    choice("scissors", "Personal care", Scissors, HEALTH),
    choice("popcorn", "Going out", Popcorn, LIFESTYLE),
    choice("clapperboard", "Films", Clapperboard, LIFESTYLE),
    choice("gamepad-2", "Games", Gamepad2, LIFESTYLE),
    choice("volleyball", "Sport", Volleyball, LIFESTYLE),
    choice("shirt", "Clothing", Shirt, LIFESTYLE),
    choice("graduation-cap", "Education", GraduationCap, LIFESTYLE),
    choice("shield", "Insurance & fees", Shield, ADMIN),
    choice("circle-ellipsis", "Other", CircleEllipsis, OTHER),
];

export const POT_ICONS: IconChoice[] = [
    choice("house", "Home", House, HOME),
    choice("house-heart", "Family home", HouseHeart, HOME),
    choice("building-2", "Flat", Building2, HOME),
    choice("heart", "Couple", Heart, FAMILY),
    choice("users", "Family", Users, FAMILY),
    choice("paw-print", "Pets", PawPrint, FAMILY),
    choice("gift", "Gift", Gift, FAMILY),
    choice("plane", "Trip", Plane, GETTING_AROUND),
    choice("tree-palm", "Holiday", TreePalm, GETTING_AROUND),
    choice("car", "Car", Car, GETTING_AROUND),
    choice("coins", "Savings", Coins, SAVING),
    choice("piggy-bank", "Piggy bank", PiggyBank, SAVING),
    choice("target", "Goal", Target, SAVING),
    choice("party-popper", "Party", PartyPopper, LIFESTYLE),
    choice("book-open", "Study", BookOpen, LIFESTYLE),
    choice("volleyball", "Sport", Volleyball, LIFESTYLE),
];

/** For a category with no icon, or one the app does not know. */
export const DEFAULT_CATEGORY_ICON = `${PREFIX}circle-ellipsis`;
/** For a new pot, and for a pot with no icon or one the app does not know. */
export const DEFAULT_POT_ICON = `${PREFIX}house`;

/** What the app stored before this set: the old 16-emoji picker, the six default categories, and 📦 for "none picked". */
const CATEGORY_EMOJI: Record<string, string> = {
    "🛒": "shopping-cart", "🍔": "utensils", "🚗": "fuel", "🏠": "house",
    "💡": "zap", "🎮": "gamepad-2", "👕": "shirt", "💊": "heart-pulse",
    "🎬": "clapperboard", "✈": "plane", "📱": "wifi", "🎁": "gift",
    "🐕": "paw-print", "💇": "scissors", "📚": "graduation-cap", "⚽": "volleyball",
    "🚆": "train-front", "🎭": "popcorn", "⚡": "zap", "🍽": "utensils",
    "📦": "circle-ellipsis",
};

/** The old 16-emoji pot picker; 💰 is also the database's default. */
const POT_EMOJI: Record<string, string> = {
    "🏠": "house", "🏡": "house-heart", "🏢": "building-2", "💰": "coins",
    "🐷": "piggy-bank", "🎯": "target", "🎁": "gift", "✈": "plane",
    "🚗": "car", "👨‍👩‍👧‍👦": "users", "❤": "heart", "🌴": "tree-palm",
    "🎉": "party-popper", "📚": "book-open", "🐕": "paw-print", "⚽": "volleyball",
};

/**
 * The icon to show for a stored value, or null when it is an emoji of the
 * user's (or the AI's) own, which is shown as it is. Anything else, such as a
 * name from a newer version or an emoji with words, gets the default icon, so
 * it never shows up as text.
 */
function find(set: IconChoice[], emoji: Record<string, string>, fallback: string, stored?: string | null): IconChoice | null {
    // The same emoji is written with or without U+FE0F, the "show in colour" mark.
    const key = (stored ?? "").replace(/\uFE0F/g, "").trim();
    const value = emoji[key] ? `${PREFIX}${emoji[key]}` : key;
    const known = set.find((icon) => icon.value === value);
    if (known) return known;
    // Flags are pairs of regional indicators, and 1️⃣ is a digit with U+20E3 on it. ℹ️ is an emoji that also counts as a letter.
    const hasEmoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(key);
    const hasWords = /(?!\p{Extended_Pictographic})\p{L}/u.test(key);
    return hasEmoji && !hasWords ? null : set.find((icon) => icon.value === fallback)!;
}

export function categoryIcon(stored?: string | null): IconChoice | null {
    return find(CATEGORY_ICONS, CATEGORY_EMOJI, DEFAULT_CATEGORY_ICON, stored);
}

export function potIcon(stored?: string | null): IconChoice | null {
    return find(POT_ICONS, POT_EMOJI, DEFAULT_POT_ICON, stored);
}
