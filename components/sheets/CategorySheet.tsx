"use client"

import { useState, useEffect } from "react"
import { AnimatedSheet } from "@/components/common/AnimatedSheet"
import {
    FormCard,
    FormTextInput,
    FormDivider,
    SheetActions
} from "@/components/common/sheet"
import { CategoryIcon } from "@/components/common/IconTile"
import { IconPicker } from "@/components/common/IconPicker"
import { CATEGORY_ICONS, DEFAULT_CATEGORY_ICON, categoryIcon } from "@/lib/constants/icon-sets"
import { cn } from "@/lib/utils"
import { Category } from "@/lib/data/types"

interface CategorySheetProps {
    isOpen: boolean
    onClose: () => void
    onSubmit: (category: { name: string; icon: string; color: string }) => void
    /** Pass category to edit, or undefined for add mode */
    category?: Category | null
}

/** For the tint behind an emoji that is not in the icon set. The set's icons have their own colours. */
const CATEGORY_COLORS = [
    { name: "Red", value: "#ef4444" },
    { name: "Orange", value: "#f97316" },
    { name: "Yellow", value: "#eab308" },
    { name: "Green", value: "#22c55e" },
    { name: "Teal", value: "#14b8a6" },
    { name: "Blue", value: "#3b82f6" },
    { name: "Violet", value: "#8b5cf6" },
    { name: "Pink", value: "#ec4899" },
]

const DEFAULT_COLOR = categoryIcon(DEFAULT_CATEGORY_ICON)!.family.color

export function CategorySheet({ isOpen, onClose, onSubmit, category }: CategorySheetProps) {
    const [name, setName] = useState("")
    const [icon, setIcon] = useState(DEFAULT_CATEGORY_ICON)
    const [color, setColor] = useState(DEFAULT_COLOR)

    const isEditMode = !!category

    // Initialize form when category changes or sheet opens
    useEffect(() => {
        if (isOpen) {
            if (category) {
                setName(category.name)
                setIcon(category.icon || DEFAULT_CATEGORY_ICON)
                setColor(category.color || DEFAULT_COLOR)
            } else {
                setName("")
                setIcon(DEFAULT_CATEGORY_ICON)
                setColor(DEFAULT_COLOR)
            }
        }
    }, [isOpen, category])

    const handleSubmit = () => {
        if (!name.trim()) return
        onSubmit({ name: name.trim(), icon, color })
        onClose()
    }

    const canSubmit = name.trim().length > 0
    const shownIcon = categoryIcon(icon)

    return (
        <AnimatedSheet isOpen={isOpen} onClose={onClose}>
            {/* Hero Preview */}
            <div className="py-8 flex flex-col items-center gap-2">
                <CategoryIcon icon={icon} color={color} size={64} />
                <span className={cn(
                    "text-lg font-medium transition-colors",
                    name ? "text-foreground" : "text-muted-foreground/40"
                )}>
                    {name || "Category name"}
                </span>
            </div>

            {/* Form Content */}
            <div className="flex-1 overflow-y-auto px-4">
                <FormCard>
                    <FormTextInput
                        label="Name"
                        value={name}
                        onChange={setName}
                        placeholder="e.g. Groceries"
                    />
                    <FormDivider />

                    {/* Icon Picker */}
                    <div className="px-4 py-3">
                        <label className="text-[10px] text-muted-foreground/50 uppercase tracking-wider font-medium block mb-3">
                            Icon
                        </label>
                        <IconPicker
                            icons={CATEGORY_ICONS}
                            selected={shownIcon}
                            onSelect={(choice) => {
                                setIcon(choice.value)
                                setColor(choice.family.color)
                            }}
                        />
                    </div>

                    {/* Color Picker, only for an emoji that is not in the set */}
                    {!shownIcon && (
                        <>
                            <FormDivider />
                            <div className="px-4 py-3">
                                <label className="text-[10px] text-muted-foreground/50 uppercase tracking-wider font-medium block mb-3">
                                    Color
                                </label>
                                <div className="flex gap-3 justify-center">
                                    {CATEGORY_COLORS.map(({ name: colorName, value }) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => setColor(value)}
                                            aria-label={colorName}
                                            aria-pressed={color === value}
                                            className={cn(
                                                "aspect-square max-w-9 flex-1 rounded-full transition-all",
                                                color === value
                                                    ? "ring-2 ring-offset-2 ring-offset-background scale-110"
                                                    : "hover:scale-105 active:scale-95"
                                            )}
                                            style={{
                                                backgroundColor: value,
                                                // @ts-expect-error CSS custom property for ring color
                                                "--tw-ring-color": value
                                            }}
                                        />
                                    ))}
                                </div>
                            </div>
                        </>
                    )}
                </FormCard>
            </div>

            {/* Actions */}
            <SheetActions
                onCancel={onClose}
                onSubmit={handleSubmit}
                submitLabel={isEditMode ? "Save Changes" : "Add Category"}
                canSubmit={canSubmit}
            />
        </AnimatedSheet>
    )
}
