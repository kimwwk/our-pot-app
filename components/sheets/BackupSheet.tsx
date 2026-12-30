"use client";

import { useState, useEffect } from "react";
import { BaseSheet } from "@/components/common/BaseSheet";
import { Button } from "@/components/ui/button";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { toast } from "sonner";
import { Loader2, Download, Share2, AlertCircle } from "lucide-react";
import { exportDatabase, getDatabaseStats, createBackupFilename } from "@/lib/data/export/db-backup-exporter";
import { saveBackupFile, shareFile, userChoosesBackupPlace, type BackupOutcome } from "@/lib/platform/file-operations";
import { isNativePlatform } from "@/lib/platform/platform-detect";
import { oneBackupAtATime, showOnBackupScreen, useIsMakingBackup, useOpenBackupScreen } from "./backup-progress";

interface BackupSheetProps {
    isOpen: boolean;
    onClose: () => void;
}

/** A problem is up to 20 words, too long to read in the 4 seconds a message normally stays. */
const PROBLEM_STAYS_MS = 10_000;
/** This one is twice as long. */
const NOT_CHECKED_STAYS_MS = 20_000;

const NOT_CHECKED = 'Backup saved, but not checked';
const COULD_NOT_CHECK = 'The app wrote the whole file to the place you chose, but could not check it there.';
const CHECK_UPLOAD = 'If that is Google Drive or a similar app, open it and check that the file has finished uploading.';

/** The message about a backup that failed, or that ended while the user was somewhere else in the app. */
let earlierMessage: string | number | undefined;

/** On the screen it would look as if it were about the backup that starts now. */
function dismissEarlierMessage() {
    if (earlierMessage !== undefined) toast.dismiss(earlierMessage);
    earlierMessage = undefined;
}

/** Say in a message how a backup ended, for a user who does not have the Backup screen open. */
export function tellElsewhere(outcome: BackupOutcome) {
    if ('problem' in outcome) {
        earlierMessage = toast.error(outcome.problem, { duration: PROBLEM_STAYS_MS });
    } else if (outcome.saved.notChecked) {
        earlierMessage = toast.info(`${NOT_CHECKED}: ${outcome.saved.name}. ${COULD_NOT_CHECK} ${CHECK_UPLOAD}`, { duration: NOT_CHECKED_STAYS_MS });
    } else if (outcome.saved.notChecked === false) { // only set when the user chose the place
        earlierMessage = toast.success(`Backup created: ${outcome.saved.name}. ${CHECK_UPLOAD}`, { duration: PROBLEM_STAYS_MS });
    } else {
        earlierMessage = tellCreated(outcome.saved.name);
    }
}

function tellCreated(name: string) {
    return toast.success(`Backup created: ${name}`);
}

/** "Last backup" only changes when a file was saved. */
export function updateLastBackupDate(outcome: BackupOutcome) {
    if ('saved' in outcome) localStorage.setItem('lastBackupDate', new Date().toISOString());
}

export function BackupSheet({ isOpen, onClose }: BackupSheetProps) {
    const { db } = useSQLite();
    const isExporting = useIsMakingBackup();
    const [outcome, setOutcome] = useState<BackupOutcome | null>(null);
    const saved = outcome && 'saved' in outcome ? outcome.saved : null;
    const problem = outcome && 'problem' in outcome ? outcome.problem : null;
    const [stats, setStats] = useState<{
        transactionCount: number;
        categoryCount: number;
        memberCount: number;
        accountCount: number;
    } | null>(null);

    // Saving can take a while, and the user can close this screen or go to another tab before it ends.
    useOpenBackupScreen(isOpen, setOutcome);

    const isNative = isNativePlatform();
    const [choosesPlace, setChoosesPlace] = useState(false);

    useEffect(() => {
        if (isOpen && db) {
            // Load database stats when sheet opens
            getDatabaseStats(db).then(setStats);
            userChoosesBackupPlace().then(setChoosesPlace);
        }
    }, [isOpen, db]);

    const handleExport = async () => {
        if (!db) {
            toast.error("Database not initialized");
            return;
        }

        setOutcome(null);
        dismissEarlierMessage();

        try {
            // Export the database
            const dbData = await exportDatabase(db);

            // Create filename
            const filename = createBackupFilename();

            // Save the file
            const result = await saveBackupFile(dbData, filename);
            updateLastBackupDate(result);
            if (!showOnBackupScreen(result)) tellElsewhere(result);
            else if ('saved' in result && !result.saved.notChecked) tellCreated(result.saved.name);

            // On web, file is already downloaded
            // On native, we can show share button
        } catch (error) {
            console.error('Backup failed:', error);
            earlierMessage = toast.error(error instanceof Error ? error.message : 'Failed to create backup');
        }
    };

    const handleShare = async () => {
        if (!saved?.uri) return;

        try {
            await shareFile(saved.uri, saved.name);
        } catch (error) {
            console.error('Share failed:', error);
            toast.error('Failed to share backup file');
        }
    };

    const getLastBackupDate = () => {
        const lastBackup = localStorage.getItem('lastBackupDate');
        if (!lastBackup) return 'Never';

        const date = new Date(lastBackup);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

        if (diffDays === 0) return 'Today';
        if (diffDays === 1) return 'Yesterday';
        if (diffDays < 7) return `${diffDays} days ago`;
        return date.toLocaleDateString();
    };

    const formatBytes = (bytes: number) => {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    };

    return (
        <BaseSheet
            isOpen={isOpen}
            onClose={onClose}
            title="Backup Database"
        >
            <div className="px-5 pb-6 space-y-6">
                {/* Database Info */}
                {stats && !saved && (
                    <div className="space-y-3">
                        <div className="rounded-lg bg-muted/50 p-4 space-y-2">
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Transactions:</span>
                                <span className="font-medium">{stats.transactionCount}</span>
                            </div>
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Members:</span>
                                <span className="font-medium">{stats.memberCount}</span>
                            </div>
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Categories:</span>
                                <span className="font-medium">{stats.categoryCount}</span>
                            </div>
                            <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Last backup:</span>
                                <span className="font-medium">{getLastBackupDate()}</span>
                            </div>
                        </div>
                    </div>
                )}

                {/* Warning about encryption */}
                {!outcome && (
                    <div className="flex gap-3 rounded-lg bg-amber-500/10 border border-amber-500/20 p-4">
                        <AlertCircle className="h-5 w-5 text-amber-500 flex-shrink-0 mt-0.5" />
                        <div className="space-y-1">
                            <p className="text-sm font-medium text-amber-900 dark:text-amber-100">
                                This backup is unencrypted
                            </p>
                            <p className="text-xs text-amber-800 dark:text-amber-200">
                                Store it securely. {isNative ? 'Use your cloud storage\'s encryption features for added security.' : 'Consider using encrypted cloud storage.'}
                            </p>
                        </div>
                    </div>
                )}

                {/* Platform-specific info */}
                {!outcome && (
                    <div className="text-sm text-muted-foreground">
                        {choosesPlace ? (
                            <p>💡 You choose where to save the file. A place outside this phone, such as Google Drive, also helps if you lose the phone.</p>
                        ) : isNative ? (
                            <p>💡 After creating the backup, you can share it to Google Drive, Dropbox, or email.</p>
                        ) : (
                            <p>💡 The file will download to your browser&apos;s Downloads folder.</p>
                        )}
                    </div>
                )}

                {problem && (
                    <div role="alert" className="rounded-lg border border-border p-4">
                        <p className="text-sm font-medium break-words">{problem}</p>
                    </div>
                )}

                {/* Success state */}
                {saved && (
                    <div className="space-y-4">
                        <div className="flex gap-3 rounded-lg bg-green-500/10 border border-green-500/20 p-4">
                            {!saved.notChecked && <div className="text-green-600 dark:text-green-400 text-2xl">✓</div>}
                            <div className="min-w-0 space-y-1">
                                <p className="text-sm font-medium text-green-900 dark:text-green-100">
                                    {saved.notChecked ? NOT_CHECKED : 'Backup created successfully'}
                                </p>
                                <p className="text-xs text-green-800 dark:text-green-200 font-mono break-words">
                                    {saved.name}
                                </p>
                                {choosesPlace && (
                                    <p className="text-xs text-green-800 dark:text-green-200">
                                        {saved.notChecked ? COULD_NOT_CHECK : 'It is in the place you chose.'} {CHECK_UPLOAD}
                                    </p>
                                )}
                            </div>
                        </div>

                        {saved.uri && (
                            <Button
                                onClick={handleShare}
                                className="w-full h-12 text-base"
                                variant="outline"
                            >
                                <Share2 className="mr-2 h-4 w-4" />
                                Share Backup
                            </Button>
                        )}
                    </div>
                )}

                {/* Action Buttons */}
                {!saved && (
                    <Button
                        onClick={() => oneBackupAtATime(handleExport)}
                        disabled={isExporting || !db}
                        className="w-full h-12 text-base"
                    >
                        {isExporting ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Creating backup...
                            </>
                        ) : (
                            <>
                                <Download className="mr-2 h-4 w-4" />
                                Create Backup
                            </>
                        )}
                    </Button>
                )}

                {saved && (
                    <Button
                        onClick={onClose}
                        className="w-full h-12 text-base"
                        variant="outline"
                    >
                        Done
                    </Button>
                )}
            </div>
        </BaseSheet>
    );
}
