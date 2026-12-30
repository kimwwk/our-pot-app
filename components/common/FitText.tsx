import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { fitFontSize, readTextZoom } from "@/lib/utils/fit-text"

if (typeof document !== "undefined") readTextZoom()

interface FitTextProps {
    /** The text as shown, used to work out the size. */
    text: string
    /** Font size when the text fits, in px. */
    maxPx: number
    /** Length to count when `children` draws part of the text smaller; the length of `text` when absent. */
    chars?: number
    className?: string
    /** Rich content to show instead of `text` (e.g. smaller decimals); size it in em. */
    children?: ReactNode
}

/**
 * One line of text that shrinks to fit the width of its box instead of
 * wrapping or overflowing it, whatever font size the phone is set to. Pure CSS:
 * the outer span is a size container and the font size never exceeds what `text`
 * needs to fit it.
 *
 * It takes the full width of its parent, so its parent needs a width that does
 * not come from its content (a block, a grid cell, a `flex-1 min-w-0` item, or
 * `w-full` in a centred flex column).
 */
export function FitText({ text, maxPx, chars, className, children }: FitTextProps) {
    return (
        <span className="@container block w-full min-w-0">
            <span
                className={cn("block whitespace-nowrap", className)}
                style={{ fontSize: fitFontSize(text, maxPx, chars) }}
            >
                {children ?? text}
            </span>
        </span>
    )
}
