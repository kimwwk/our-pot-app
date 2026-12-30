"use client"

import { useState, useEffect } from "react"
import { AnimatedSheet } from "@/components/common/AnimatedSheet"
import {
    FormCard,
    FormTextInput,
    SheetActions
} from "@/components/common/sheet"
import { MemberAvatar } from "@/components/common/MemberAvatar"
import { cn } from "@/lib/utils"
import { Member } from "@/lib/data/types"

interface MemberSheetProps {
    isOpen: boolean
    onClose: () => void
    onSubmit: (member: { name: string }) => void
    /** Pass member to edit, or undefined for add mode */
    member?: Member | null
    /** Decides the avatar; see Member.position */
    position: number
}

export function MemberSheet({ isOpen, onClose, onSubmit, member, position }: MemberSheetProps) {
    const [name, setName] = useState("")

    const isEditMode = !!member

    // Initialize form when member changes or sheet opens
    useEffect(() => {
        if (isOpen) {
            if (member) {
                setName(member.name)
            } else {
                setName("")
            }
        }
    }, [isOpen, member])

    const handleSubmit = () => {
        if (!name.trim()) return
        onSubmit({ name: name.trim() })
        onClose()
    }

    const canSubmit = name.trim().length > 0

    return (
        <AnimatedSheet isOpen={isOpen} onClose={onClose}>
            {/* Hero Preview */}
            <div className="px-4 py-8 flex flex-col items-center gap-3">
                <MemberAvatar
                    member={{ name, is_kitty: 0, position }}
                    size={80}
                    className={cn("transition-opacity", !name.trim() && "opacity-40")}
                />
                <span className={cn(
                    "max-w-full text-center text-lg font-medium line-clamp-2 break-words transition-colors",
                    name ? "text-foreground" : "text-muted-foreground/40"
                )}>
                    {name || "Member name"}
                </span>
            </div>

            {/* Form Content */}
            <div className="flex-1 overflow-y-auto px-4">
                <FormCard>
                    <FormTextInput
                        label="Name"
                        value={name}
                        onChange={setName}
                        placeholder="e.g. Alice"
                    />
                </FormCard>
            </div>

            {/* Actions */}
            <SheetActions
                onCancel={onClose}
                onSubmit={handleSubmit}
                submitLabel={isEditMode ? "Save Changes" : "Add Member"}
                canSubmit={canSubmit}
            />
        </AnimatedSheet>
    )
}
