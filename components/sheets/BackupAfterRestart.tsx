"use client";

import { useEffect, useState } from "react";
import { oneBackupAtATime, showOnBackupScreen } from "./backup-progress";
import { BackupSheet, tellElsewhere, updateLastBackupDate } from "./BackupSheet";
import { earlierBackupIsSaved, onBackupSavedAfterRestart, type BackupOutcome } from "@/lib/platform/file-operations";

/** Opens the Backup screen with the result when Android closed the app while the user was saving the file. */
export function BackupAfterRestart() {
    const [outcome, setOutcome] = useState<BackupOutcome | null>(null);
    useEffect(() => onBackupSavedAfterRestart((ended) => {
        updateLastBackupDate(ended);
        if (showOnBackupScreen(ended)) return;
        // After a slow save the user can be in a form by now. The Backup screen would open hidden under it.
        if (document.querySelector('[role="dialog"]')) tellElsewhere(ended);
        else setOutcome(ended);
    }), []);
    useEffect(() => void oneBackupAtATime(earlierBackupIsSaved), []);

    return <BackupSheet isOpen={outcome !== null} onClose={() => setOutcome(null)} earlier={outcome} />;
}
