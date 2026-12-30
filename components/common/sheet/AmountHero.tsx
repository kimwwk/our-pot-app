"use client"

import { cn } from "@/lib/utils"
import { currencyDecimals, typedCurrencySymbol } from "@/lib/utils/format"
import { FitText } from "@/components/common/FitText"

interface AmountHeroProps {
    amount: string
    /** The pot's currency: sets the symbol and the decimals shown. */
    currency?: string
    onTap?: () => void
    className?: string
}

/** "98765432" → "98,765,432" */
function groupThousands(whole: string): string {
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

/**
 * Format amount string for display with thousands separators and the
 * currency's decimals (2 unless stated).
 * - "" → "0.00" ("0" with 0 decimals)
 * - "100" → "100.00" ("100" with 0 decimals)
 * - "100.5" → "100.50"
 * - "98765432" → "98,765,432.00" ("98,765,432" with 0 decimals)
 * - "0." → "0." (typing in progress)
 */
export function formatDisplayAmount(amount: string, decimals: number = 2): string {
    const [whole, typedDecimals] = (amount || "0").split(".")
    const grouped = groupThousands(whole || "0")

    // If user is typing decimal (ends with .), show as-is
    if (amount.endsWith(".")) return `${grouped}.`

    if (typedDecimals !== undefined) return `${grouped}.${typedDecimals.padEnd(decimals, "0")}`
    return decimals > 0 ? `${grouped}.${"0".repeat(decimals)}` : grouped
}

/**
 * Large tappable amount display for sheets.
 * Shows currency symbol and amount in hero style at top of sheet.
 * Amount updates live when used with AmountInputOverlay.
 * Formats with the currency's decimals, and shrinks to stay on one line for
 * large amounts.
 */
export function AmountHero({
    amount,
    currency = "GBP",
    onTap,
    className
}: AmountHeroProps) {
    const symbol = typedCurrencySymbol(currency)
    const displayAmount = formatDisplayAmount(amount, currencyDecimals(currency))

    return (
        <button
            onClick={onTap}
            className={cn("w-full py-8 flex flex-col items-center", className)}
            type="button"
            disabled={!onTap}
        >
            <FitText text={`${symbol}${displayAmount}`} maxPx={60} className="text-center leading-none">
                <span className="text-[0.5em] text-muted-foreground/40 mr-1 font-light">
                    {symbol}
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
