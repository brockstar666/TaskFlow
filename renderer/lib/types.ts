/**
 * Structural mirror of `main/services/workspace-types.ts`.
 *
 * The backend tsconfig has its own rootDir and cannot import from `renderer/`,
 * so these shapes are duplicated. Keep the two files in sync.
 */

export type Priority = "none" | "low" | "medium" | "high";

/** Label colors are badge colors from the design system. */
export type LabelColor = "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "magenta";

/** Labels are defined once for the whole workspace and referenced by id from cards. */
export interface Label {
  id: string;
  name: string;
  color: LabelColor;
}

/** Icons a smart list can wear in the sidebar; `lib/filters.ts` maps these to glyphs. */
export type SmartListIcon =
  | "star"
  | "flag"
  | "target"
  | "box"
  | "bolt"
  | "bookmark"
  | "clock"
  | "users"
  | "check"
  | "bell"
  | "rocket"
  | "inbox";

export type DueFilter = "any" | "overdue" | "today" | "week" | "scheduled" | "none";

export type StatusFilter = "any" | "open" | "completed";

/**
 * The conditions a card has to satisfy, used by both saved smart lists and the
 * board's own filter. An empty list or `"any"` means the field is not filtered on.
 */
export interface FilterCriteria {
  boardIds: string[];
  labelIds: string[];
  priorities: Priority[];
  due: DueFilter;
  status: StatusFilter;
  text: string;
}

/** A named, saved filter that spans every board. */
export interface SmartList {
  id: string;
  name: string;
  icon: SmartListIcon;
  color: LabelColor;
  criteria: FilterCriteria;
  createdAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: string;
}

export interface TaskComment {
  id: string;
  body: string;
  createdAt: string;
  /** When the body was last changed after posting, or null if it never was. */
  editedAt: string | null;
}

export interface Task {
  id: string;
  /**
   * The card this one is a subtask of, or null for a top-level card. A subtask may
   * sit in any column of its parent's board — one parent can have subtasks spread
   * over several columns at once, and the parent follows them. Nesting is one level
   * deep.
   */
  parentId: string | null;
  title: string;
  description: string;
  priority: Priority;
  dueDate: string | null;
  labelIds: string[];
  completed: boolean;
  archivedAt: string | null;
  comments: TaskComment[];
  attachments: Attachment[];
  createdAt: string;
  updatedAt: string;
}

export interface BoardColumn {
  id: string;
  name: string;
  tasks: Task[];
}

export interface Board {
  id: string;
  name: string;
  columns: BoardColumn[];
  createdAt: string;
  /** Set when the board is archived: out of the sidebar's Boards list and every filter. */
  archivedAt: string | null;
}

export interface Workspace {
  version: 1;
  labels: Label[];
  smartLists: SmartList[];
  boards: Board[];
}
