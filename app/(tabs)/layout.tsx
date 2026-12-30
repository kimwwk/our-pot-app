"use client";

import { BottomNav } from "@/components/common/BottomNav"
import { PotSwitcher } from "@/components/common/PotSwitcher"
import { AnalyticsTracker } from "@/components/common/AnalyticsTracker"
import { BackupAfterRestart } from "@/components/sheets/BackupAfterRestart"
import { useSQLite } from "@/lib/data/contexts/SQLiteContext"

export default function TabsLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const { db, error } = useSQLite()

    // Without the database no tab has anything to show.
    if (error && !db) {
        return (
            <main className="flex min-h-screen items-center justify-center px-8">
                <p role="alert" className="max-w-xs text-center text-lg font-medium text-foreground">
                    Our Pot couldn&apos;t open your data. Close the app and open it again.
                    Don&apos;t uninstall the app: that deletes your records.
                </p>
            </main>
        )
    }

    return (
        <div className="flex flex-col min-h-screen">
            <AnalyticsTracker />
            <BackupAfterRestart />
            {/* Header with PotSwitcher */}
            <header className="flex-none z-30 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] px-6">
                <div className="flex items-center justify-between">
                    <PotSwitcher />
                    <button className="h-10 w-10 shrink-0 flex items-center justify-center rounded-full bg-card text-muted-foreground hover:text-foreground ring-1 ring-border transition-colors">
                        <span className="material-symbols-outlined">notifications</span>
                    </button>
                </div>
            </header>

            <main className="flex-1 overflow-y-auto no-scrollbar pb-40">
                <div className="max-w-md mx-auto px-6">
                    {children}
                </div>
            </main>
            <BottomNav />
        </div>
    )
}
