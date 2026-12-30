"use client"

import { cn } from "@/lib/utils"
import { formatTypedCurrency } from "@/lib/utils/format"
import { quickAmountsFor } from "@/lib/constants/pot"
import { FitText } from "@/components/common/FitText"

interface QuickAmountButtonsProps {
    /** Preset amounts in the currency's main unit; the currency's usual ones when absent. */
    amounts?: number[]
    currency?: string
    onSelect: (amount: number) => void
    selectedAmount?: number
    className?: string
}

/**
 * Quick amount selection buttons for contributions.
 * Displays preset amounts in a horizontal row.
 *
 * @example
 * <QuickAmountButtons
 *   currency="JPY"
 *   onSelect={(amt) => setAmount(amt.toString())}
 *   selectedAmount={parseFloat(amount)}
 * />
 */
export function QuickAmountButtons({
    amounts,
    currency = "GBP",
    onSelect,
    selectedAmount,
    className
}: QuickAmountButtonsProps) {
    return (
        <div className={cn("grid grid-cols-4 gap-2", className)}>
            {(amounts ?? quickAmountsFor(currency)).map((value) => {
                const isSelected = selectedAmount === value
                // Presets are whole amounts: "$50", not "$50.00"
                const label = formatTypedCurrency(value * 100, currency).replace(/\.00$/, "")
                return (
                    <button
                        key={value}
                        onClick={() => onSelect(value)}
                        className={cn(
                            "h-12 px-1.5 rounded-xl font-medium transition-all active:scale-95",
                            isSelected
                                ? "bg-primary text-primary-foreground shadow-md"
                                : "bg-muted/40 text-foreground hover:bg-muted/60"
                        )}
                        type="button"
                    >
                        <FitText text={label} maxPx={15} className="text-center" />
                    </button>
                )
            })}
        </div>
    )
}
