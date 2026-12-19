"use client";

import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { startOfMonth } from "@/lib/utils/months";

interface MonthSliderProps {
  /** The months to choose from, oldest first (first day of each month). */
  months: Date[];
  selectedMonth: Date;
  onMonthChange: (month: Date) => void;
}

export function MonthSlider({ months, selectedMonth, onMonthChange }: MonthSliderProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const formatMonth = (date: Date) => {
    return date.toLocaleDateString("en-US", { month: "short" });
  };

  const formatYear = (date: Date) => {
    return date.getFullYear().toString();
  };

  const isSameMonth = (date1: Date, date2: Date) => {
    return (
      date1.getFullYear() === date2.getFullYear() &&
      date1.getMonth() === date2.getMonth()
    );
  };

  const isCurrentMonth = (date: Date) => {
    const now = new Date();
    return isSameMonth(date, now);
  };

  // By date, not by position, so they still go to the nearest month when the
  // selected one is not in the list (its last entry was just deleted).
  const handlePrevMonth = () => {
    const earlier = months.filter((m) => m < startOfMonth(selectedMonth));
    if (earlier.length > 0) {
      onMonthChange(earlier[earlier.length - 1]);
    }
  };

  const handleNextMonth = () => {
    const later = months.find((m) => m > selectedMonth);
    if (later) {
      onMonthChange(later);
    }
  };

  // Auto-scroll to selected month: jump there when the list of months is new
  // (a long pot would otherwise glide past every month), glide when the user moves.
  const scrolledMonthsRef = useRef<Date[] | null>(null);
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const selectedIndex = months.findIndex((m) => isSameMonth(m, selectedMonth));
    const selectedButton = container.children[selectedIndex] as HTMLElement;

    if (selectedButton) {
      selectedButton.scrollIntoView({
        behavior: scrolledMonthsRef.current === months ? "smooth" : "instant",
        block: "nearest",
        inline: "center",
      });
      scrolledMonthsRef.current = months;
    }
  }, [selectedMonth, months]);

  return (
    <div className="relative pt-4 pb-2">
      <div className="flex items-center gap-2">
        <button
          onClick={handlePrevMonth}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-card hover:bg-muted transition-colors shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <div
          ref={scrollContainerRef}
          className="flex gap-6 overflow-x-auto no-scrollbar scroll-smooth flex-1"
        >
          {months.map((month) => {
            const isSelected = isSameMonth(month, selectedMonth);
            const isCurrent = isCurrentMonth(month);

            return (
              <button
                key={month.toISOString()}
                onClick={() => onMonthChange(month)}
                className="flex flex-col items-center gap-1 shrink-0 group"
              >
                <span
                  className={cn(
                    "text-sm font-medium transition-colors",
                    isSelected
                      ? "text-foreground font-bold"
                      : "text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  {formatMonth(month)}
                </span>
                <span
                  className={cn(
                    "text-[10px] transition-colors",
                    isSelected
                      ? "text-muted-foreground"
                      : "text-muted-foreground/60"
                  )}
                >
                  {formatYear(month)}
                </span>
                <div
                  className={cn(
                    "h-1 rounded-full transition-all",
                    isSelected
                      ? "w-6 bg-primary shadow-[0_0_10px_rgba(19,236,91,0.5)]"
                      : isCurrent
                      ? "w-1.5 bg-muted-foreground/30"
                      : "w-1 bg-transparent group-hover:bg-muted-foreground/20"
                  )}
                />
              </button>
            );
          })}
        </div>

        <button
          onClick={handleNextMonth}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-card hover:bg-muted transition-colors shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
