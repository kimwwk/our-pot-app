"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { logEvent } from "@/lib/utils/analytics"

/**
 * Reports one screen_view to Firebase Analytics whenever the route changes.
 * The plugin's setCurrentScreen sends a screen_view too: using both counts a screen twice.
 * Renders nothing. No-ops off-device (see lib/utils/analytics).
 */
export function AnalyticsTracker() {
  const pathname = usePathname()

  useEffect(() => {
    const screenName = pathname === "/" ? "home" : pathname.replace(/^\//, "")
    void logEvent("screen_view", { screen_name: screenName, screen_class: screenName })
  }, [pathname])

  return null
}
