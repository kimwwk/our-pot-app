"use client"

import { cn } from "@/lib/utils"
import { FitText } from "@/components/common/FitText"

interface AmountHeroProps {
    amount: string
    currencySymbol?: string
    onTap?: () => void
    className?: string
}

/** "98765432" → "98,765,432" */
function groupThousands(whole: string): string {
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

/**
 * Format amount string for display with thousands separators and 2 decimal places.
 * - "" → "0.00"
 * - "100" → "100.00"
 * - "100.5" → "100.50"
 * - "98765432" → "98,765,432.00"
 * - "0." → "0." (typing in progress)
 */
function formatDisplayAmount(amount: string): string {
    if (!amount) return "0.00"

    const [whole, decimal] = amount.split(".")

    // If user is typing decimal (ends with .), show as-is
    if (amount.endsWith(".")) return `${groupThousands(whole)}.`

    // If has decimal point, pad to 2 places
    if (decimal !== undefined) return `${groupThousands(whole)}.${decimal.padEnd(2, "0")}`

    // No decimal, add .00
    return `${groupThousands(whole)}.00`
}

/**
 * Large tappable amount display for sheets.
 * Shows currency symbol and amount in hero style at top of sheet.
 * Amount updates live when used with AmountInputOverlay.
 * Automatically formats to 2 decimal places for display, and shrinks to stay
 * on one line for large amounts.
 */
export function AmountHero({
    amount,
    currencySymbol = "£",
    onTap,
    className
}: AmountHeroProps) {
    const displayAmount = formatDisplayAmount(amount)

    return (
        <button
            onClick={onTap}
            className={cn("w-full py-8 flex flex-col items-center", className)}
            type="button"
            disabled={!onTap}
        >
            <FitText text={`${currencySymbol}${displayAmount}`} maxPx={60} className="text-center leading-none">
                <span className="text-[0.5em] text-muted-foreground/40 mr-1 font-light">
                    {currencySymbol}
                </span>
                <span className={cn(
                    "font-bold tracking-tight transition-colors",
                    amount ? "text-foreground" : "text-muted-foreground/20"
                )}>
                    {displayAmount}
                </span>
            </FitText>
        </button>
    )
}
