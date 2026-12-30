"use client"

import { useState, useEffect } from "react"
import { AnimatedSheet } from "@/components/common/AnimatedSheet"
import {
    FormCard,
    FormTextInput,
    FormDivider,
    SheetActions
} from "@/components/common/sheet"
import { cn } from "@/lib/utils"
import { Account } from "@/lib/data/types"
import { PotIcon } from "@/components/common/IconTile"
import { IconPicker } from "@/components/common/IconPicker"
import { POT_ICONS, potIcon } from "@/lib/constants/icon-sets"
import { CURRENCIES } from "@/lib/constants/pot"
import { currencySymbol, formatCurrencyFullSign } from "@/lib/utils/format"

export interface PotInput {
    name: string
    emoji?: string
    currency: string
}

interface PotSheetProps {
    isOpen: boolean
    onClose: () => void
    /** The icon is there only when the user picked one, so that other changes leave it alone. */
    onSubmit: (pot: PotInput) => void
    /** Pass account to edit, or undefined for create mode */
    pot?: Account | null
    /** Loading state for submit button */
    isSubmitting?: boolean
}

/** 1,500 with the full sign, so that no two currencies look the same: "JP¥1,500", "CN¥1,500". */
const exampleAmount = (currency: string) => formatCurrencyFullSign(150000, currency).replace(/\.00$/, "")

export function PotSheet({ isOpen, onClose, onSubmit, pot, isSubmitting = false }: PotSheetProps) {
    const [name, setName] = useState("")
    const [pickedIcon, setPickedIcon] = useState<string>()
    const [currency, setCurrency] = useState("GBP")

    const isEditMode = !!pot

    // Initialize/reset form when sheet opens
    useEffect(() => {
        if (isOpen) {
            setPickedIcon(undefined)
            if (pot) {
                setName(pot.name)
                setCurrency(pot.currency)
            } else {
                setName("")
                setCurrency("GBP")
            }
        }
    }, [isOpen, pot])

    const handleSubmit = () => {
        if (!name.trim()) return
        onSubmit({ name: name.trim(), currency, ...(pickedIcon && { emoji: pickedIcon }) })
    }

    const canSubmit = name.trim().length > 0 && !isSubmitting
    const icon = pickedIcon ?? pot?.emoji
    const selectedCurrency = CURRENCIES.find(c => c.code === currency)
    const currencyChanged = !!pot && pot.currency !== currency

    return (
        <AnimatedSheet isOpen={isOpen} onClose={onClose}>
            {/* Hero Preview - shows icon and pot name */}
            <div className="px-4 py-8 flex flex-col items-center gap-2">
                <PotIcon icon={icon} size={64} />
                <span className={cn(
                    "max-w-full text-center text-lg font-medium line-clamp-2 break-words transition-colors",
                    name ? "text-foreground" : "text-muted-foreground/40"
                )}>
                    {name || "Pot name"}
                </span>
            </div>

            {/* Form Content */}
            <div className="flex-1 overflow-y-auto px-4">
                <FormCard>
                    {/* Name Input */}
                    <FormTextInput
                        label="Name"
                        value={name}
                        onChange={setName}
                        placeholder="e.g. Household Expenses"
                    />
                    <FormDivider />

                    {/* Icon Picker */}
                    <div className="px-4 py-3">
                        <label className="text-[10px] text-muted-foreground/50 uppercase tracking-wider font-medium block mb-3">
                            Icon
                        </label>
                        <IconPicker
                            icons={POT_ICONS}
                            selected={potIcon(icon)}
                            onSelect={(choice) => setPickedIcon(choice.value)}
                        />
                    </div>

                    <FormDivider />

                    {/* Currency Picker */}
                    <div className="px-4 py-3">
                        <label className="text-[10px] text-muted-foreground/50 uppercase tracking-wider font-medium block mb-3">
                            Currency
                        </label>
                        <div className="grid grid-cols-4 gap-2">
                            {CURRENCIES.map((c) => (
                                <button
                                    key={c.code}
                                    type="button"
                                    onClick={() => setCurrency(c.code)}
                                    aria-label={c.name}
                                    aria-pressed={currency === c.code}
                                    className={cn(
                                        "py-2 px-1 rounded-xl flex flex-col items-center leading-tight transition-all",
                                        currency === c.code
                                            ? "bg-primary text-primary-foreground ring-2 ring-primary/20"
                                            : "bg-muted/50 text-muted-foreground hover:bg-muted active:scale-95"
                                    )}
                                >
                                    <span className="text-sm font-semibold">{c.symbol ?? currencySymbol(c.code)}</span>
                                    <span className="text-[10px] font-medium">{c.code}</span>
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-muted-foreground/60 mt-2 text-center">
                            {selectedCurrency?.name ?? currency}
                        </p>
                        {currencyChanged && (
                            <p className="text-xs text-warning mt-1 text-center">
                                Amounts keep their numbers: {exampleAmount(pot.currency)} becomes {exampleAmount(currency)}. Nothing is converted.
                            </p>
                        )}
                    </div>
                </FormCard>
            </div>

            {/* Actions */}
            <SheetActions
                onCancel={onClose}
                onSubmit={handleSubmit}
                submitLabel={isEditMode ? "Save Changes" : "Create Pot"}
                canSubmit={canSubmit}
                isSubmitting={isSubmitting}
                submittingLabel={isEditMode ? "Saving..." : "Creating..."}
            />
        </AnimatedSheet>
    )
}
