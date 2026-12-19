import { IconTile } from "@/components/common/IconTile"
import { cn } from "@/lib/utils"
import type { IconChoice } from "@/lib/constants/icon-sets"

interface IconPickerProps {
    icons: IconChoice[]
    /** The icon shown now; null when it is an emoji that is not in the set. */
    selected: IconChoice | null
    onSelect: (icon: IconChoice) => void
}

/** Every icon in a set, each with its name under it. */
export function IconPicker({ icons, selected, onSelect }: IconPickerProps) {
    return (
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Icon">
            {icons.map((icon) => {
                const isSelected = icon.value === selected?.value
                return (
                    <button
                        key={icon.value}
                        type="button"
                        onClick={() => onSelect(icon)}
                        aria-label={icon.label.replace("\u00AD", "")}
                        aria-pressed={isSelected}
                        className={cn(
                            "flex flex-col items-center gap-1.5 rounded-2xl px-0.5 pt-2 pb-1 transition-all active:scale-95",
                            isSelected ? "bg-primary/10 ring-2 ring-inset ring-primary" : "hover:bg-muted/50"
                        )}
                    >
                        <IconTile icon={icon} size={44} />
                        <span className={cn(
                            "flex min-h-[26px] items-start text-center text-[10px] font-bold leading-[13px]",
                            isSelected ? "text-foreground" : "text-muted-foreground"
                        )}>
                            {icon.label}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}
