"use client";

import { useEffect, useState } from "react";
import { BackupSheet } from "./BackupSheet";
import { onBackupSavedAfterRestart, type BackupOutcome } from "@/lib/platform/file-operations";

/** Opens the Backup screen with the result when Android closed the app while the user was saving the file. */
export function BackupAfterRestart() {
    const [outcome, setOutcome] = useState<BackupOutcome | null>(null);
    useEffect(() => onBackupSavedAfterRestart(setOutcome), []);

    return <BackupSheet isOpen={outcome !== null} onClose={() => setOutcome(null)} earlier={outcome} />;
}
