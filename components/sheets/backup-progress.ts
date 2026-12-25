/**
 * What there is one of in the whole app: the backup that is being made, and the Backup screen that the
 * user has open. Not kept in the screen itself, because going to another tab takes that screen away
 * while the file is still being saved.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { BackupOutcome } from "@/lib/platform/file-operations";

let isMaking = false;
const listeners = new Set<() => void>();

function setIsMaking(value: boolean) {
    isMaking = value;
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** Does nothing while another backup is being made: both would use the same temporary file. */
export async function oneBackupAtATime(make: () => Promise<void>): Promise<void> {
    if (isMaking) return;
    setIsMaking(true);
    try {
        await make();
    } finally {
        setIsMaking(false);
    }
}

export function useIsMakingBackup(): boolean {
    return useSyncExternalStore(subscribe, () => isMaking, () => false);
}

type ShowOutcome = (outcome: BackupOutcome | null) => void;
let openScreen: ShowOutcome | null = null;

/** Each time the Backup screen opens, it starts with `earlier`. After that it shows how a new backup ends. */
export function useOpenBackupScreen(isOpen: boolean, show: ShowOutcome, earlier: BackupOutcome | null) {
    useEffect(() => {
        if (!isOpen) return;
        openScreen = show;
        show(earlier);
        return () => { if (openScreen === show) openScreen = null; };
    }, [isOpen, show, earlier]);
}

/** Show how a backup ended on the Backup screen. False when the user does not have it open. */
export function showOnBackupScreen(outcome: BackupOutcome): boolean {
    openScreen?.(outcome);
    return openScreen !== null;
}
