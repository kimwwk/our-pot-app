import { cn } from "@/lib/utils"
import { categoryIcon, potIcon, type IconChoice } from "@/lib/constants/icon-sets"

interface IconTileProps {
    /** Null shows the stored emoji instead. */
    icon: IconChoice | null
    emoji?: string | null
    /** Tint behind an emoji. */
    color?: string | null
    size: number
    className?: string
}

/** Decorative: the name is always written next to it, so screen readers skip it. */
export function IconTile({ icon, emoji, color, size, className }: IconTileProps) {
    return (
        <span
            aria-hidden="true"
            className={cn(
                "inline-flex shrink-0 items-center justify-center leading-none",
                icon ? icon.family.className : "bg-muted",
                className
            )}
            style={{
                width: size,
                height: size,
                borderRadius: size * 0.3,
                fontSize: size * 0.5,
                backgroundColor: !icon && color ? `${color}20` : undefined,
            }}
        >
            {icon ? <icon.Icon size={Math.round(size * 0.52)} strokeWidth={2} /> : emoji}
        </span>
    )
}

/** A category's icon, from what is stored in `categories.icon`. */
export function CategoryIcon({ icon, color, size = 40, className }: {
    icon?: string | null
    color?: string | null
    size?: number
    className?: string
}) {
    return <IconTile icon={categoryIcon(icon)} emoji={icon} color={color} size={size} className={className} />
}

/** A pot's icon, from what is stored in `accounts.emoji`. */
export function PotIcon({ icon, size = 40, className }: { icon?: string | null; size?: number; className?: string }) {
    return <IconTile icon={potIcon(icon)} emoji={icon} size={size} className={className} />
}
