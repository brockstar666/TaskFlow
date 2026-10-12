/**
 * Display formatting for due dates, timestamps and file sizes.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function parseDateOnly(value: string): Date | null {
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Whole days from today to the given `yyyy-MM-dd` value; `null` when unparseable. */
export function daysUntil(dueDate: string): number | null {
  const parsed = parseDateOnly(dueDate);
  if (!parsed) return null;
  const diff = startOfDay(parsed).getTime() - startOfDay(new Date()).getTime();
  return Math.round(diff / 86400000);
}

export function formatDueDate(dueDate: string): string {
  const parsed = parseDateOnly(dueDate);
  if (!parsed) return dueDate;

  const offset = daysUntil(dueDate);
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";

  const sameYear = parsed.getFullYear() === new Date().getFullYear();
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
}

/** Local `yyyy-MM-dd`, which is the format due dates are stored in. */
export function toDateOnly(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayIso(): string {
  return toDateOnly(new Date());
}

/** A due date `days` from today, for the quick “Tomorrow” / “Next week” commands. */
export function addDaysIso(days: number): string {
  const date = startOfDay(new Date());
  date.setDate(date.getDate() + days);
  return toDateOnly(date);
}

const MONTH_KEY = /^(\d{4})-(\d{2})$/;

/** `yyyy-MM`, how the calendar's month is kept in the URL. */
export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}`;
}

export function parseMonthKey(key: string): { year: number; monthIndex: number } | null {
  const match = MONTH_KEY.exec(key);
  if (!match) return null;
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return null;
  return { year: Number(match[1]), monthIndex };
}

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && parseMonthKey(value) !== null;
}

export function shiftMonth(key: string, delta: number): string {
  const parsed = parseMonthKey(key);
  const base = parsed ? new Date(parsed.year, parsed.monthIndex, 1) : new Date();
  return toMonthKey(new Date(base.getFullYear(), base.getMonth() + delta, 1));
}

export function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;

  const sameYear = parsed.getFullYear() === new Date().getFullYear();
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unitIndex]}`;
}
