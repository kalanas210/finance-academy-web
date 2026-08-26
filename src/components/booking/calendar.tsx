"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Props = {
  /** yyyy-MM-dd → number of open slots that day. */
  availability: Record<string, number>;
  value: string | null;
  onChange: (dayKey: string) => void;
  loading?: boolean;
};

export function BookingCalendar({ availability, value, onChange, loading }: Props) {
  const today = startOfDay(new Date());
  const [cursor, setCursor] = useState(() => (value ? parseISO(value) : today));
  const [direction, setDirection] = useState(1);

  const grid = useMemo(() => {
    const start = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [cursor]);

  const monthKey = format(cursor, "yyyy-MM");
  const canGoBack = !isSameMonth(cursor, today) && !isBefore(cursor, today);

  const move = (delta: number) => {
    setDirection(delta);
    setCursor((c) => (delta > 0 ? addMonths(c, 1) : subMonths(c, 1)));
  };

  return (
    <div className="rounded-2xl border border-line bg-white p-2 shadow-[var(--shadow-card)] sm:p-6">
      <div className="flex items-center justify-between">
        <div className="overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={monthKey}
              initial={{ opacity: 0, y: direction * 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: direction * -12 }}
              transition={{ duration: 0.25 }}
              className="text-[1.2rem] text-ink-900"
            >
              {format(cursor, "MMMM yyyy")}
            </motion.p>
          </AnimatePresence>
        </div>
        <div className="flex gap-2">
          <NavButton onClick={() => move(-1)} disabled={!canGoBack} label="Previous month">
            <ChevronLeft className="size-4" />
          </NavButton>
          <NavButton onClick={() => move(1)} label="Next month">
            <ChevronRight className="size-4" />
          </NavButton>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-7 gap-0.5 text-center sm:gap-1">
        {WEEKDAYS.map((d) => (
          <span
            key={d}
            className="pb-2 text-[0.65rem] font-bold uppercase tracking-[0.1em] text-ink-300"
          >
            {d.slice(0, 2)}
          </span>
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={monthKey}
          initial={{ opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: direction * -24 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="grid grid-cols-7 gap-0.5 sm:gap-1"
        >
          {grid.map((day) => {
            const key = format(day, "yyyy-MM-dd");
            const count = availability[key] ?? 0;
            const outside = !isSameMonth(day, cursor);
            const past = isBefore(day, today);
            const selected = value === key;
            const disabled = count === 0 || past;

            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => onChange(key)}
                aria-label={`${format(day, "EEEE d MMMM")}${count ? `, ${count} slots available` : ", unavailable"}`}
                aria-pressed={selected}
                className={cn(
                  // Seven square cells across a 320px phone would be 33px tall,
                  // so below sm the cell keeps a 44px height and simply gives up
                  // being square. Pairing min-h with aspect-square instead would
                  // widen the cell to 44px and overflow the row.
                  "relative flex min-h-11 w-full flex-col items-center justify-center rounded-xl text-[0.875rem] font-medium transition-all duration-200 sm:aspect-square",
                  outside && "opacity-35",
                  disabled && "cursor-not-allowed text-ink-300",
                  !disabled &&
                    !selected &&
                    "text-ink-800 hover:bg-brand-50 hover:text-brand-700 focus-visible:bg-brand-50",
                  selected && "bg-pine-800 text-white shadow-[var(--shadow-card)]",
                  isSameDay(day, today) && !selected && "ring-1 ring-inset ring-line-strong",
                )}
              >
                {format(day, "d")}
                {count > 0 ? (
                  <span
                    className={cn(
                      "absolute bottom-1.5 size-1 rounded-full transition-colors",
                      selected ? "bg-accent-400" : "bg-brand-400",
                    )}
                  />
                ) : null}
              </button>
            );
          })}
        </motion.div>
      </AnimatePresence>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4 text-[0.75rem] text-ink-400">
        <span className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-brand-400" /> Slots available
        </span>
        <span className="flex items-center gap-2">
          <span className="size-2.5 rounded-[4px] bg-pine-800" /> Selected
        </span>
        {loading ? <span className="ml-auto animate-pulse">Checking calendar…</span> : null}
      </div>
    </div>
  );
}

function NavButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="grid size-9 place-items-center rounded-full border border-line text-ink-700 transition hover:border-brand-400 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-line disabled:hover:text-ink-700"
    >
      {children}
    </button>
  );
}
