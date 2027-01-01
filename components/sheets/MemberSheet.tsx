"use client"

import { useState, useEffect, useRef } from "react"
import { AnimatedSheet } from "@/components/common/AnimatedSheet"
import {
    FormCard,
    FormTextInput,
    SheetActions
} from "@/components/common/sheet"
import { MemberAvatar } from "@/components/common/MemberAvatar"
import { cn } from "@/lib/utils"
import { isMemberNameTaken } from "@/lib/data/member-name"
import { Member } from "@/lib/data/types"

interface MemberSheetProps {
    isOpen: boolean
    onClose: () => void
    onSubmit: (member: { name: string }) => void
    /** Pass member to edit, or undefined for add mode */
    member?: Member | null
    /** Everyone in the pot, The Pot itself included: two of them can't have the same name */
    members: Member[]
    /** Decides the avatar; see Member.position */
    position: number
}

export function MemberSheet({ isOpen, onClose, onSubmit, member, members, position }: MemberSheetProps) {
    const [name, setName] = useState("")
    // The button can still be tapped while the sheet slides away: that must not add the person twice.
    const isSubmitted = useRef(false)

    const isEditMode = !!member

    // Initialize form when member changes or sheet opens
    useEffect(() => {
        if (isOpen) {
            isSubmitted.current = false
            if (member) {
                setName(member.name)
            } else {
                setName("")
            }
        }
    }, [isOpen, member])

    const isNameTaken = isMemberNameTaken(name, members, member)
    const canSubmit = name.trim().length > 0 && !isNameTaken

    const handleSubmit = () => {
        if (!canSubmit || isSubmitted.current) return
        isSubmitted.current = true
        onSubmit({ name: name.trim() })
        onClose()
    }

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
                errorMessage={isNameTaken ? "Someone in this pot already has this name." : undefined}
            />
        </AnimatedSheet>
    )
}
