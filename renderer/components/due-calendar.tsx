/**
 * Month calendar of cards laid out on their due dates, the alternative view for
 * the Scheduled filter.
 *
 * The month is URL state owned by the caller; this component only lays out the
 * cards it is given. Every card on a day is listed, so cells grow rather than
 * hiding anything behind a "+N more".
 */

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Checkbox, Text } from "@glaze/core/components";
import { cn } from "@glaze/core/utils";

import type { CardMatch } from "../lib/filters";
import { parseMonthKey, shiftMonth, toDateOnly, todayIso, toMonthKey } from "../lib/format";

/** 0 = Sunday. Follows the user's locale where the runtime exposes week info. */
function firstDayOfWeek(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    return info ? info.firstDay % 7 : 0;
  } catch {
    return 0;
  }
}

interface DueCalendarProps {
  /** `yyyy-MM`. */
  month: string;
  matches: CardMatch[];
  onMonthChange: (month: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleComplete: (match: CardMatch, completed: boolean) => void;
}

export function DueCalendar({
  month,
  matches,
  onMonthChange,
  onOpenTask,
  onToggleComplete,
}: DueCalendarProps) {
  const weekStart = React.useMemo(firstDayOfWeek, []);
  const now = new Date();
  const { year, monthIndex } = parseMonthKey(month) ?? {
    year: now.getFullYear(),
    monthIndex: now.getMonth(),
  };
  const today = todayIso();

  const byDay = React.useMemo(() => {
    const grouped = new Map<string, CardMatch[]>();
    for (const match of matches) {
      const day = match.task.dueDate;
      if (day === null) continue;
      const list = grouped.get(day);
      if (list) list.push(match);
      else grouped.set(day, [match]);
    }
    return grouped;
  }, [matches]);

  const first = new Date(year, monthIndex, 1);
  const leading = (first.getDay() - weekStart + 7) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const weeks = Math.ceil((leading + daysInMonth) / 7);
  const days = Array.from(
    { length: weeks * 7 },
    (_, index) => new Date(year, monthIndex, 1 - leading + index),
  );

  const weekdayNames = Array.from({ length: 7 }, (_, index) =>
    // 4 January 2026 was a Sunday.
    new Date(2026, 0, 4 + ((weekStart + index) % 7)).toLocaleDateString(undefined, {
      weekday: "short",
    }),
  );

  const title = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const isCurrentMonth = month === toMonthKey(now);
  const inMonth = matches.filter((match) => match.task.dueDate?.startsWith(month)).length;

  return (
    <div className="flex min-w-[560px] flex-col gap-3">
      <div className="flex items-center gap-2">
        <Text variant="large-strong" className="min-w-0 flex-1" truncate>
          {title}
        </Text>
        <Text variant="small" color="tertiary" className="shrink-0 tabular-nums">
          {inMonth} this month
        </Text>
        <Button
          iconOnly
          size="small"
          variant="transparent"
          aria-label="Previous month"
          onClick={() => onMonthChange(shiftMonth(month, -1))}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="small"
          disabled={isCurrentMonth}
          onClick={() => onMonthChange(toMonthKey(now))}
        >
          Today
        </Button>
        <Button
          iconOnly
          size="small"
          variant="transparent"
          aria-label="Next month"
          onClick={() => onMonthChange(shiftMonth(month, 1))}
        >
          <ChevronRight />
        </Button>
      </div>

      <div
        role="grid"
        aria-label={title}
        className="grid grid-cols-7 overflow-hidden rounded-panel border border-separator"
      >
        {weekdayNames.map((name) => (
          <div key={name} role="columnheader" className="bg-well px-2 py-1">
            <Text variant="small-strong" color="tertiary">
              {name}
            </Text>
          </div>
        ))}

        {days.map((date, index) => {
          const iso = toDateOnly(date);
          const outside = date.getMonth() !== monthIndex;
          const isToday = iso === today;
          const cards = byDay.get(iso) ?? [];
          return (
            <div
              key={iso}
              role="gridcell"
              data-date={iso}
              aria-label={date.toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
              className={cn(
                "flex min-h-24 min-w-0 flex-col gap-1 border-t border-separator p-1",
                index % 7 !== 0 && "border-l",
                outside && "bg-well",
              )}
            >
              <div className="flex justify-end">
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full",
                    isToday && "bg-accent",
                  )}
                >
                  <Text
                    variant={isToday ? "small-strong" : "small"}
                    color={isToday ? "inherit" : outside ? "quaternary" : "secondary"}
                    className={cn("tabular-nums", isToday && "text-white")}
                  >
                    {date.getDate()}
                  </Text>
                </span>
              </div>

              {cards.map((match) => (
                <CalendarCard
                  key={match.task.id}
                  match={match}
                  onOpen={() => onOpenTask(match.task.id)}
                  onToggleComplete={(completed) => onToggleComplete(match, completed)}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface CalendarCardProps {
  match: CardMatch;
  onOpen: () => void;
  onToggleComplete: (completed: boolean) => void;
}

function CalendarCard({ match, onOpen, onToggleComplete }: CalendarCardProps) {
  const { task, board, column } = match;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={task.title}
      title={`${task.title}\n${board.name} · ${column.name}${task.parentId === null ? "" : " · Subtask"}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
      className="flex min-w-0 cursor-default items-center gap-1.5 rounded-md border border-secondary bg-control-subtle px-1.5 py-1 hover:bg-list-hover focus-visible:outline-2 focus-visible:outline-ring"
    >
      {/* The checkbox is a nested control, so keep its clicks off the card. */}
      <span
        className="flex shrink-0"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Checkbox
          checked={task.completed}
          onCheckedChange={(checked) => onToggleComplete(checked === true)}
          aria-label={`Mark ${task.title} complete`}
        />
      </span>
      <Text
        variant="small"
        color={task.completed ? "tertiary" : "primary"}
        truncate
        className={cn("min-w-0 flex-1", task.completed && "line-through")}
      >
        {task.title}
      </Text>
    </div>
  );
}
