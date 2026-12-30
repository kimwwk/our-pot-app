"use client";

import { useEffect } from "react";
import { oneBackupAtATime, showOnBackupScreen } from "./backup-progress";
import { tellElsewhere, updateLastBackupDate } from "./BackupSheet";
import { earlierBackupIsSaved, onBackupSavedAfterRestart } from "@/lib/platform/file-operations";

/** Android can close the app while the user is saving a backup. Once the app runs again, this tells how that backup ended. */
export function BackupAfterRestart() {
    useEffect(() => onBackupSavedAfterRestart((ended) => {
        updateLastBackupDate(ended);
        // Never opens the Backup screen: the user can be doing something else by now, and it would take their taps.
        if (!showOnBackupScreen(ended)) tellElsewhere(ended);
    }), []);
    useEffect(() => void oneBackupAtATime(earlierBackupIsSaved), []);

    return null;
}
