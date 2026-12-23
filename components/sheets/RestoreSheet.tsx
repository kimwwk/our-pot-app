"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BaseSheet } from "@/components/common/BaseSheet";
import { Button } from "@/components/ui/button";
import { useSQLite } from "@/lib/data/contexts/SQLiteContext";
import { toast } from "sonner";
import { Loader2, Upload, AlertTriangle, FileUp, Undo2 } from "lucide-react";
import { checkBackup, describeBackup, readBackupFile, RestoreError, type TableRows } from "@/lib/data/import/backup-file";
import { previewSafetyCopy, restoreBackup, undoLastRestore, type SafetyCopyPreview } from "@/lib/data/import/db-backup-importer";
import { loadSafetyCopy, type SafetyCopy } from "@/lib/data/import/safety-copy";
import { pickBackupFile } from "@/lib/platform/file-operations";
import { formatDateTime } from "@/lib/utils/format";

interface RestoreSheetProps {
    isOpen: boolean;
    onClose: () => void;
}

/** What the user is asked to confirm: a backup file, or without one the data from before the last restore. */
interface Choice {
    tables: TableRows[];
    file?: { name: string; size: number; safetyCopy: SafetyCopyPreview | null };
}

const messageOf = (error: unknown, otherwise: string) => (error instanceof RestoreError ? error.message : otherwise);

export function RestoreSheet({ isOpen, onClose }: RestoreSheetProps) {
    const { db, startScreensAgain } = useSQLite();
    const [safetyCopy, setSafetyCopy] = useState<SafetyCopy | null>(null);
    const [choice, setChoice] = useState<Choice | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [isReadingFile, setIsReadingFile] = useState(false);
    const [isRestoring, setIsRestoring] = useState(false);
    const restoreStarted = useRef(false);

    useEffect(() => {
        if (!isOpen || !db) return;
        setChoice(null);
        setProblem(null);
        loadSafetyCopy(db).then(setSafetyCopy, (error) => {
            setSafetyCopy(null);
            setProblem(messageOf(error, "The app's data couldn't be read."));
        });
    }, [isOpen, db]);

    const choose = (next: Choice | null) => {
        setChoice(next);
        setProblem(null);
        setConfirmed(false);
    };

    const handleSelectFile = async () => {
        const file = await pickBackupFile();
        if (!file || !db) return;

        setIsReadingFile(true);
        try {
            const tables = readBackupFile(file.data);
            await checkBackup(db, tables);
            choose({ tables, file: { name: file.name, size: file.data.length, safetyCopy: await previewSafetyCopy(db) } });
        } catch (error) {
            console.error('Backup file refused:', error);
            setProblem(messageOf(error, "The file couldn't be read."));
        } finally {
            setIsReadingFile(false);
        }
    };

    const handleRestore = async () => {
        if (!db || !choice || restoreStarted.current) return;
        restoreStarted.current = true;
        setIsRestoring(true);

        try {
            if (choice.file) {
                await restoreBackup(db, choice.tables, choice.file.safetyCopy?.savedAt === null);
                toast.success('Database restored successfully!');
            } else {
                await undoLastRestore(db);
                toast.success('The last restore was undone.');
            }
            startScreensAgain(); // this sheet too, so it closes
        } catch (error) {
            console.error('Restore failed:', error);
            if (error instanceof RestoreError) {
                choose(null);
                setProblem(error.message);
            } else {
                toast.error('Something went wrong. Check your data, and undo the restore if it looks wrong.');
                startScreensAgain();
            }
        } finally {
            restoreStarted.current = false;
            setIsRestoring(false);
        }
    };

    const formatBytes = (bytes: number) => {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    };

    const contents = useMemo(() => choice && describeBackup(choice.tables), [choice]);

    return (
        <BaseSheet
            isOpen={isOpen}
            onClose={() => { if (!isRestoring) onClose(); }}
            title="Restore from Backup"
        >
            <div className="px-5 pb-6 space-y-6">
                {/* Warning Banner */}
                <div className="flex gap-3 rounded-lg bg-red-500/10 border border-red-500/20 p-4">
                    <AlertTriangle className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
                    <div className="space-y-1">
                        <p className="text-sm font-medium text-red-900 dark:text-red-100">
                            This will replace ALL your current data
                        </p>
                        <p className="text-xs text-red-800 dark:text-red-200">
                            You can undo the restore here.
                        </p>
                    </div>
                </div>

                {problem && (
                    <div role="alert" className="rounded-lg border border-border p-4 space-y-1">
                        <p className="text-sm font-medium">{problem}</p>
                        <p className="text-xs text-muted-foreground">Your data was not changed.</p>
                    </div>
                )}

                {/* File Selection */}
                {!choice && (
                    <Button
                        onClick={handleSelectFile}
                        disabled={isReadingFile}
                        className="w-full h-12 text-base"
                        variant="outline"
                    >
                        {isReadingFile ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Loading...
                            </>
                        ) : (
                            <>
                                <FileUp className="mr-2 h-4 w-4" />
                                Select Backup File
                            </>
                        )}
                    </Button>
                )}

                {/* Undo */}
                {!choice && safetyCopy && (
                    <div className="rounded-lg bg-muted/50 p-4 space-y-3">
                        <div className="space-y-1">
                            <p className="text-sm font-medium">Undo the last restore</p>
                            <p className="text-xs text-muted-foreground">
                                Go back to the data this phone had until {formatDateTime(safetyCopy.savedAt)}.
                            </p>
                        </div>
                        <Button
                            onClick={() => choose({ tables: safetyCopy.tables })}
                            disabled={isReadingFile}
                            className="w-full"
                            variant="outline"
                        >
                            <Undo2 className="mr-2 h-4 w-4" />
                            Undo Last Restore
                        </Button>
                    </div>
                )}

                {/* What was chosen */}
                {choice && contents && (
                    <div className="space-y-4">
                        <div className="rounded-lg bg-muted/50 p-4 space-y-3">
                            {choice.file ? (
                                <>
                                    <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">File:</span>
                                        <span className="font-medium font-mono text-xs">{choice.file.name}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">Size:</span>
                                        <span className="font-medium">{formatBytes(choice.file.size)}</span>
                                    </div>
                                </>
                            ) : (
                                <p className="text-sm">
                                    You will go back to the data this phone had until {safetyCopy && formatDateTime(safetyCopy.savedAt)}.
                                    What you added after the restore will be replaced too.
                                </p>
                            )}
                            <div className="border-t border-border/50 my-2"></div>
                            <div className="space-y-2">
                                <p className="text-sm font-medium">{choice.file ? 'This backup contains:' : 'That data contains:'}</p>
                                <div className="grid grid-cols-[auto_auto] justify-between gap-2 text-sm">
                                    <div>
                                        <span className="text-muted-foreground">Transactions:</span>
                                        <span className="ml-2 font-medium">{contents.transactionCount}</span>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">Accounts:</span>
                                        <span className="ml-2 font-medium">{contents.accountCount}</span>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">Members:</span>
                                        <span className="ml-2 font-medium">{contents.memberCount}</span>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground">Categories:</span>
                                        <span className="ml-2 font-medium">{contents.categoryCount}</span>
                                    </div>
                                </div>
                                {contents.oldestTransaction && contents.newestTransaction && (
                                    <div className="text-xs text-muted-foreground mt-2">
                                        Date range: {contents.oldestTransaction} to {contents.newestTransaction}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* What is saved, and what is lost */}
                        {!choice.file?.safetyCopy ? (
                            <p className="text-sm text-muted-foreground">
                                The data on the phone now is saved first, so you can come back to it.
                            </p>
                        ) : choice.file.safetyCopy.stays ? (
                            <p className="text-sm text-muted-foreground">
                                Nothing changed since the last restore, so undo will still go back to the data this
                                phone had until {formatDateTime(choice.file.safetyCopy.savedAt)}.
                            </p>
                        ) : (
                            <p className="rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-sm font-medium text-red-900 dark:text-red-100">
                                {choice.file.safetyCopy.savedAt
                                    ? `The data this phone had until ${formatDateTime(choice.file.safetyCopy.savedAt)} will be deleted for good.`
                                    : "The older data saved for undo can't be read. Closing the app and opening it again may help. If you go on, it will be deleted for good."}
                                {' '}After this restore, undo goes back to the data on the phone now.
                            </p>
                        )}

                        {/* Confirmation Checkbox */}
                        <label className="flex items-start gap-3 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={confirmed}
                                onChange={(e) => setConfirmed(e.target.checked)}
                                className="mt-1 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                            />
                            <span className="text-sm text-foreground">
                                {choice.file?.safetyCopy && !choice.file.safetyCopy.stays
                                    ? 'I understand this will replace my current data and delete the older data for good'
                                    : 'I understand this will replace my current data'}
                            </span>
                        </label>

                        {/* Action Buttons */}
                        <div className="flex gap-2">
                            <Button
                                onClick={() => choose(null)}
                                variant="outline"
                                className="flex-1"
                                disabled={isRestoring}
                            >
                                Cancel
                            </Button>
                            <Button
                                onClick={handleRestore}
                                disabled={!confirmed || isRestoring}
                                className="flex-1"
                            >
                                {isRestoring ? (
                                    <>
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                        Restoring...
                                    </>
                                ) : choice.file ? (
                                    <>
                                        <Upload className="mr-2 h-4 w-4" />
                                        Restore Backup
                                    </>
                                ) : (
                                    <>
                                        <Undo2 className="mr-2 h-4 w-4" />
                                        Undo Restore
                                    </>
                                )}
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </BaseSheet>
    );
}
