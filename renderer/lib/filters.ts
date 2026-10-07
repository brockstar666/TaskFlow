/**
 * Filters and smart lists: one criteria shape that both the sidebar's saved lists
 * and the board's toolbar filter are expressed in.
 *
 * A criteria is a conjunction of independent tests — board, labels, priority, due
 * date, completion, free text — where an empty field means "don't care". Archived
 * cards never match anything; they are off the board by definition.
 */

import {
  Bell,
  Bookmark,
  Box,
  CalendarDays,
  CircleCheck,
  Clock,
  Flag,
  Hourglass,
  Inbox,
  Rocket,
  Star,
  Target,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { daysUntil } from "./format";
import type {
  Board,
  BoardColumn,
  DueFilter,
  FilterCriteria,
  Label,
  LabelColor,
  Priority,
  SmartList,
  SmartListIcon,
  Task,
  Workspace,
} from "./types";
import { createId, matchesQuery, nowIso, resolveLabels } from "./workspace-ops";

export function emptyCriteria(): FilterCriteria {
  return { boardIds: [], labelIds: [], priorities: [], due: "any", status: "any", text: "" };
}

/** Whether a criteria actually narrows anything down. */
export function isCriteriaActive(criteria: FilterCriteria): boolean {
  return (
    criteria.boardIds.length > 0 ||
    criteria.labelIds.length > 0 ||
    criteria.priorities.length > 0 ||
    criteria.due !== "any" ||
    criteria.status !== "any" ||
    criteria.text.trim().length > 0
  );
}

/** How many conditions a criteria carries, for the board filter button's badge. */
export function countConditions(criteria: FilterCriteria): number {
  return (
    (criteria.boardIds.length > 0 ? 1 : 0) +
    criteria.labelIds.length +
    criteria.priorities.length +
    (criteria.due !== "any" ? 1 : 0) +
    (criteria.status !== "any" ? 1 : 0) +
    (criteria.text.trim().length > 0 ? 1 : 0)
  );
}

export const DUE_FILTER_NAMES: Record<DueFilter, string> = {
  any: "Any",
  overdue: "Overdue",
  today: "Due today",
  week: "Next 7 days",
  scheduled: "Scheduled",
  none: "No due date",
};

export const DUE_FILTERS: readonly DueFilter[] = [
  "any",
  "overdue",
  "today",
  "week",
  "scheduled",
  "none",
];

export const PRIORITY_FILTER_NAMES: Record<Priority, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "No priority",
};

export const PRIORITY_FILTERS: readonly Priority[] = ["high", "medium", "low", "none"];

function matchesDue(dueDate: string | null, due: DueFilter): boolean {
  if (due === "any") return true;
  if (due === "none") return dueDate === null;
  if (dueDate === null) return false;

  const offset = daysUntil(dueDate);
  if (offset === null) return false;
  switch (due) {
    case "overdue":
      return offset < 0;
    case "today":
      return offset === 0;
    case "week":
      return offset >= 0 && offset <= 7;
    case "scheduled":
      return offset > 0;
  }
}

/**
 * `labels` are the card's own resolved labels, so free-text search can match a
 * label name the way board search already does.
 */
export function matchesCriteria(
  task: Task,
  criteria: FilterCriteria,
  labels: Label[] = [],
): boolean {
  if (task.archivedAt !== null) return false;
  if (criteria.status === "open" && task.completed) return false;
  if (criteria.status === "completed" && !task.completed) return false;
  if (criteria.priorities.length > 0 && !criteria.priorities.includes(task.priority)) return false;
  if (
    criteria.labelIds.length > 0 &&
    !criteria.labelIds.some((labelId) => task.labelIds.includes(labelId))
  ) {
    return false;
  }
  if (!matchesDue(task.dueDate, criteria.due)) return false;
  if (criteria.text.trim().length > 0 && !matchesQuery(task, criteria.text, labels)) return false;
  return true;
}

export interface CardMatch {
  board: Board;
  column: BoardColumn;
  task: Task;
}

/** Every card in the workspace that satisfies `criteria`, in board/column order. */
export function collectMatches(workspace: Workspace, criteria: FilterCriteria): CardMatch[] {
  const matches: CardMatch[] = [];
  for (const board of workspace.boards) {
    // An archived board is put away: its cards stay out of every filter and list.
    if (board.archivedAt !== null) continue;
    if (criteria.boardIds.length > 0 && !criteria.boardIds.includes(board.id)) continue;
    for (const column of board.columns) {
      for (const task of column.tasks) {
        if (!matchesCriteria(task, criteria, resolveLabels(workspace.labels, task.labelIds))) {
          continue;
        }
        matches.push({ board, column, task });
      }
    }
  }
  return matches;
}

export function countMatches(workspace: Workspace, criteria: FilterCriteria): number {
  return collectMatches(workspace, criteria).length;
}

/** Dated cards first and soonest first; undated cards keep their board order. */
export function byDueDate(a: CardMatch, b: CardMatch): number {
  const left = a.task.dueDate;
  const right = b.task.dueDate;
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -1 : 1;
}

export type BuiltInFilterId = "all" | "late" | "today" | "scheduled";

export interface BuiltInFilter {
  id: BuiltInFilterId;
  name: string;
  icon: LucideIcon;
  criteria: FilterCriteria;
}

/** The fixed filters at the top of the sidebar; all of them look at open cards. */
export const BUILT_IN_FILTERS: readonly BuiltInFilter[] = [
  { id: "all", name: "All", icon: Inbox, criteria: { ...emptyCriteria(), status: "open" } },
  {
    id: "late",
    name: "Late",
    icon: Hourglass,
    criteria: { ...emptyCriteria(), status: "open", due: "overdue" },
  },
  {
    id: "today",
    name: "Today",
    icon: Clock,
    criteria: { ...emptyCriteria(), status: "open", due: "today" },
  },
  {
    id: "scheduled",
    name: "Scheduled",
    icon: CalendarDays,
    criteria: { ...emptyCriteria(), status: "open", due: "scheduled" },
  },
];

export function findBuiltInFilter(filterId: string): BuiltInFilter | undefined {
  return BUILT_IN_FILTERS.find((filter) => filter.id === filterId);
}

export const SMART_LIST_ICONS: readonly SmartListIcon[] = [
  "star",
  "flag",
  "target",
  "box",
  "bolt",
  "bookmark",
  "clock",
  "users",
  "check",
  "bell",
  "rocket",
  "inbox",
];

export const SMART_LIST_ICON_COMPONENT: Record<SmartListIcon, LucideIcon> = {
  star: Star,
  flag: Flag,
  target: Target,
  box: Box,
  bolt: Zap,
  bookmark: Bookmark,
  clock: Clock,
  users: Users,
  check: CircleCheck,
  bell: Bell,
  rocket: Rocket,
  inbox: Inbox,
};

export const SMART_LIST_ICON_NAMES: Record<SmartListIcon, string> = {
  star: "Star",
  flag: "Flag",
  target: "Target",
  box: "Box",
  bolt: "Bolt",
  bookmark: "Bookmark",
  clock: "Clock",
  users: "People",
  check: "Check",
  bell: "Bell",
  rocket: "Rocket",
  inbox: "Inbox",
};

/** Badge colors as icon tints, the same hues labels use. */
export const SMART_LIST_ICON_COLOR: Record<LabelColor, string> = {
  blue: "text-support-blue",
  green: "text-support-green",
  yellow: "text-support-yellow",
  orange: "text-support-orange",
  red: "text-support-red",
  purple: "text-support-purple",
  magenta: "text-support-magenta",
};

export function createSmartList(
  name: string,
  icon: SmartListIcon,
  color: LabelColor,
  criteria: FilterCriteria,
): SmartList {
  return { id: createId(), name, icon, color, criteria, createdAt: nowIso() };
}

export function findSmartList(workspace: Workspace, listId: string): SmartList | undefined {
  return workspace.smartLists.find((list) => list.id === listId);
}

export function addSmartList(workspace: Workspace, list: SmartList): Workspace {
  return { ...workspace, smartLists: [...workspace.smartLists, list] };
}

/** Identity is preserved when nothing changed, so a no-op edit skips the save. */
export function updateSmartList(
  workspace: Workspace,
  listId: string,
  update: (list: SmartList) => SmartList,
): Workspace {
  const smartLists = workspace.smartLists.map((list) => (list.id === listId ? update(list) : list));
  return smartLists.every((list, index) => list === workspace.smartLists[index])
    ? workspace
    : { ...workspace, smartLists };
}

export function removeSmartList(workspace: Workspace, listId: string): Workspace {
  const smartLists = workspace.smartLists.filter((list) => list.id !== listId);
  return smartLists.length === workspace.smartLists.length
    ? workspace
    : { ...workspace, smartLists };
}
