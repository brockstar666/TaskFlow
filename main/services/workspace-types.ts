/**
 * Workspace data model plus parsing/normalization helpers.
 *
 * The renderer keeps a structural mirror of these types in `renderer/lib/types.ts`
 * because the backend tsconfig has its own rootDir and cannot reach renderer
 * sources. Keep the two files in sync.
 */

import { randomUUID } from "node:crypto";

export type Priority = "none" | "low" | "medium" | "high";

const PRIORITIES: readonly string[] = ["none", "low", "medium", "high"];

/** Label colors are badge colors from the design system. */
export type LabelColor = "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "magenta";

export const LABEL_COLORS: readonly LabelColor[] = [
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "purple",
  "magenta",
];

const MAX_LABEL_NAME = 40;
const MAX_LABELS_PER_TASK = 12;

/** Labels are defined once for the whole workspace and referenced by id from cards. */
export interface Label {
  id: string;
  name: string;
  color: LabelColor;
}

/** Icons a smart list can wear in the sidebar; the renderer maps these to glyphs. */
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

const SMART_LIST_ICONS: readonly string[] = [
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

export type DueFilter = "any" | "overdue" | "today" | "week" | "scheduled" | "none";

const DUE_FILTERS: readonly string[] = ["any", "overdue", "today", "week", "scheduled", "none"];

export type StatusFilter = "any" | "open" | "completed";

const STATUS_FILTERS: readonly string[] = ["any", "open", "completed"];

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

const MAX_SMART_LIST_NAME = 40;
const MAX_FILTER_TEXT = 100;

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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asPriority(value: unknown): Priority {
  return typeof value === "string" && PRIORITIES.includes(value) ? (value as Priority) : "none";
}

function asDueDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function asIsoOrNull(value: unknown): string | null {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

function asIdOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asLabelColor(value: unknown): LabelColor | null {
  return typeof value === "string" && (LABEL_COLORS as readonly string[]).includes(value)
    ? (value as LabelColor)
    : null;
}

function asStringList(value: unknown): string[] {
  return asArray(value)
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function normalizeLabel(input: unknown, index: number): Label | null {
  const record = asRecord(input);
  if (!record) return null;
  const name = asString(record.name, "").trim();
  if (name.length === 0) return null;
  return {
    id: asString(record.id, randomUUID()),
    name: name.slice(0, MAX_LABEL_NAME),
    color: asLabelColor(record.color) ?? LABEL_COLORS[index % LABEL_COLORS.length],
  };
}

/**
 * The workspace's label palette while a document is being read.
 *
 * Labels are shared by every board, and cards reference them by id, so ids that are
 * not in the palette are dropped. Two older shapes are folded in as they are found,
 * which is why the palette has to be able to grow while boards are read:
 *
 * - labels that lived on an individual board (`board.labels`) are adopted here, and
 *   same-named labels from different boards collapse into one
 * - free-text tags that lived on a card (`task.labels`) find or create a label by name
 */
class LabelPalette {
  readonly labels: Label[] = [];

  hasId(id: string): boolean {
    return this.labels.some((label) => label.id === id);
  }

  private byName(name: string): Label | undefined {
    const needle = name.trim().toLowerCase();
    return this.labels.find((label) => label.name.toLowerCase() === needle);
  }

  /** Merge an already-formed label, keeping its id when nothing else claims it. */
  adopt(label: Label): string {
    const existing = this.byName(label.name);
    if (existing) return existing.id;

    const id = this.hasId(label.id) ? randomUUID() : label.id;
    this.labels.push({ ...label, id });
    return id;
  }

  idForName(name: string): string {
    const existing = this.byName(name);
    if (existing) return existing.id;

    const created: Label = {
      id: randomUUID(),
      name: name.trim().slice(0, MAX_LABEL_NAME),
      color: LABEL_COLORS[this.labels.length % LABEL_COLORS.length],
    };
    this.labels.push(created);
    return created.id;
  }
}

function asSmartListIcon(value: unknown): SmartListIcon {
  return typeof value === "string" && SMART_LIST_ICONS.includes(value)
    ? (value as SmartListIcon)
    : "star";
}

function normalizeCriteria(input: unknown): FilterCriteria {
  const record = asRecord(input) ?? {};
  return {
    boardIds: asStringList(record.boardIds),
    labelIds: asStringList(record.labelIds),
    priorities: asStringList(record.priorities).filter((entry): entry is Priority =>
      PRIORITIES.includes(entry),
    ),
    due:
      typeof record.due === "string" && DUE_FILTERS.includes(record.due)
        ? (record.due as DueFilter)
        : "any",
    status:
      typeof record.status === "string" && STATUS_FILTERS.includes(record.status)
        ? (record.status as StatusFilter)
        : "any",
    text: asString(record.text, "").slice(0, MAX_FILTER_TEXT),
  };
}

function normalizeSmartList(input: unknown, index: number): SmartList | null {
  const record = asRecord(input);
  if (!record) return null;
  const name = asString(record.name, "").trim();
  if (name.length === 0) return null;

  return {
    id: asString(record.id, randomUUID()),
    name: name.slice(0, MAX_SMART_LIST_NAME),
    icon: asSmartListIcon(record.icon),
    color: asLabelColor(record.color) ?? LABEL_COLORS[index % LABEL_COLORS.length],
    criteria: normalizeCriteria(record.criteria),
    createdAt: asString(record.createdAt, new Date().toISOString()),
  };
}

/**
 * Examples for a workspace that has never had smart lists. A workspace that has the
 * key but no entries left is respected as-is — the user deleted them on purpose.
 */
export function defaultSmartLists(): SmartList[] {
  const timestamp = new Date().toISOString();
  return [
    {
      id: randomUUID(),
      name: "Prioritized",
      icon: "flag",
      color: "blue",
      createdAt: timestamp,
      criteria: {
        boardIds: [],
        labelIds: [],
        priorities: ["high"],
        due: "any",
        status: "open",
        text: "",
      },
    },
    {
      id: randomUUID(),
      name: "This Week",
      icon: "clock",
      color: "purple",
      createdAt: timestamp,
      criteria: {
        boardIds: [],
        labelIds: [],
        priorities: [],
        due: "week",
        status: "open",
        text: "",
      },
    },
  ];
}

function normalizeAttachment(input: unknown): Attachment | null {
  const record = asRecord(input);
  if (!record) return null;
  const filePath = asString(record.path, "");
  if (filePath.length === 0) return null;
  return {
    id: asString(record.id, randomUUID()),
    name: asString(record.name, "Attachment"),
    path: filePath,
    size: asNumber(record.size, 0),
    addedAt: asString(record.addedAt, new Date().toISOString()),
  };
}

function normalizeComment(input: unknown): TaskComment | null {
  const record = asRecord(input);
  if (!record) return null;
  const body = asString(record.body, "");
  if (body.trim().length === 0) return null;
  return {
    id: asString(record.id, randomUUID()),
    body,
    createdAt: asString(record.createdAt, new Date().toISOString()),
    editedAt: asIsoOrNull(record.editedAt),
  };
}

/**
 * `boardLabelIds` maps ids from a board's own former palette onto the shared one.
 */
function normalizeTask(
  input: unknown,
  palette: LabelPalette,
  boardLabelIds: Map<string, string>,
): Task | null {
  const record = asRecord(input);
  if (!record) return null;
  const timestamp = new Date().toISOString();

  const fromIds = asStringList(record.labelIds)
    .map((id) => boardLabelIds.get(id) ?? id)
    .filter((id) => palette.hasId(id));
  // `labels` held free text before there was a palette at all; migrate those names.
  const fromNames = asStringList(record.labels).map((name) => palette.idForName(name));

  return {
    id: asString(record.id, randomUUID()),
    parentId: asIdOrNull(record.parentId),
    title: asString(record.title, "Untitled task"),
    description: asString(record.description, ""),
    priority: asPriority(record.priority),
    dueDate: asDueDate(record.dueDate),
    labelIds: Array.from(new Set([...fromIds, ...fromNames])).slice(0, MAX_LABELS_PER_TASK),
    completed: asBoolean(record.completed, false),
    archivedAt: asIsoOrNull(record.archivedAt),
    comments: asArray(record.comments)
      .map(normalizeComment)
      .filter((comment): comment is TaskComment => comment !== null),
    attachments: asArray(record.attachments)
      .map(normalizeAttachment)
      .filter((attachment): attachment is Attachment => attachment !== null),
    createdAt: asString(record.createdAt, timestamp),
    updatedAt: asString(record.updatedAt, timestamp),
  };
}

function normalizeColumn(
  input: unknown,
  palette: LabelPalette,
  boardLabelIds: Map<string, string>,
): BoardColumn | null {
  const record = asRecord(input);
  if (!record) return null;
  return {
    id: asString(record.id, randomUUID()),
    name: asString(record.name, "Untitled column"),
    tasks: asArray(record.tasks)
      .map((entry) => normalizeTask(entry, palette, boardLabelIds))
      .filter((task): task is Task => task !== null),
  };
}

/**
 * Repair subtask links once a board's columns have been read.
 *
 * A subtask is an ordinary task naming another task *on the same board* as its
 * `parentId`, and nesting is one level deep. The parent may sit in a different
 * column — one card can have subtasks spread across several. Links that cannot
 * hold — a missing or self-referential parent, a parent that is itself a subtask,
 * or a cycle — are dropped, which simply leaves the card top level.
 *
 * Each column is then ordered so cards sharing a parent are contiguous, with the
 * parent leading when it is in that column and the block otherwise keeping the
 * position of its first subtask: the order the board renders, and the order drop
 * positions are measured against.
 */
function resolveSubtaskLinks(columns: BoardColumn[]): BoardColumn[] {
  // A link is only a candidate here; whether it survives depends on the parent
  // being top level, which is known once every candidate has been collected.
  const ids = new Set(columns.flatMap((column) => column.tasks.map((task) => task.id)));
  const candidates = new Map<string, string>();
  for (const column of columns) {
    for (const task of column.tasks) {
      if (task.parentId === null || task.parentId === task.id) continue;
      if (!ids.has(task.parentId)) continue;
      candidates.set(task.id, task.parentId);
    }
  }

  // Dropping a grandchild's link is what keeps nesting flat, and it breaks cycles.
  const parentOf = (taskId: string): string | null => {
    const parentId = candidates.get(taskId);
    if (parentId === undefined || candidates.has(parentId)) return null;
    return parentId;
  };

  return columns.map((column) => {
    const blocks = new Map<string, Task[]>();
    for (const task of column.tasks) {
      const parentId = parentOf(task.id);
      const linked = parentId === task.parentId ? task : { ...task, parentId };
      const key = parentId ?? task.id;

      const block = blocks.get(key);
      if (block === undefined) blocks.set(key, [linked]);
      else if (parentId === null) block.unshift(linked);
      else block.push(linked);
    }

    return { ...column, tasks: [...blocks.values()].flat() };
  });
}

function normalizeBoard(input: unknown, palette: LabelPalette): Board | null {
  const record = asRecord(input);
  if (!record) return null;

  // Labels used to be owned by each board; fold any into the shared palette first.
  const boardLabelIds = new Map<string, string>();
  asArray(record.labels).forEach((entry, index) => {
    const label = normalizeLabel(entry, index);
    if (label) boardLabelIds.set(label.id, palette.adopt(label));
  });

  return {
    id: asString(record.id, randomUUID()),
    name: asString(record.name, "Untitled board"),
    createdAt: asString(record.createdAt, new Date().toISOString()),
    archivedAt: asIsoOrNull(record.archivedAt),
    columns: resolveSubtaskLinks(
      asArray(record.columns)
        .map((entry) => normalizeColumn(entry, palette, boardLabelIds))
        .filter((column): column is BoardColumn => column !== null),
    ),
  };
}

/**
 * Coerce untrusted data (persisted JSON or an IPC payload) into a valid Workspace.
 * Throws when the payload is not an object at all; individual malformed entries are
 * dropped rather than failing the whole document.
 */
export function normalizeWorkspace(input: unknown): Workspace {
  const record = asRecord(input);
  if (!record) {
    throw new Error("Workspace data must be a JSON object with a `boards` array");
  }

  const palette = new LabelPalette();
  asArray(record.labels).forEach((entry, index) => {
    const label = normalizeLabel(entry, index);
    if (label) palette.adopt(label);
  });

  // Boards are read first because reading them can migrate older label shapes into
  // the palette, which the smart lists below are then checked against.
  const boards = asArray(record.boards)
    .map((entry) => normalizeBoard(entry, palette))
    .filter((board): board is Board => board !== null);

  const boardIds = new Set(boards.map((board) => board.id));
  const smartLists = (
    record.smartLists === undefined
      ? defaultSmartLists()
      : asArray(record.smartLists)
          .map(normalizeSmartList)
          .filter((list): list is SmartList => list !== null)
  ).map((list) => ({
    ...list,
    // A list that still points at a deleted board or label would silently match
    // nothing, so drop those references instead of keeping them.
    criteria: {
      ...list.criteria,
      boardIds: list.criteria.boardIds.filter((id) => boardIds.has(id)),
      labelIds: list.criteria.labelIds.filter((id) => palette.hasId(id)),
    },
  }));

  // `palette.labels` is handed out by reference so labels migrated while reading the
  // boards still land in the returned document.
  return { version: 1, labels: palette.labels, smartLists, boards };
}

function emptyTask(
  title: string,
  description: string,
  labelIds: string[] = [],
  parentId: string | null = null,
): Task {
  const timestamp = new Date().toISOString();
  return {
    id: randomUUID(),
    parentId,
    title,
    description,
    priority: "none",
    dueDate: null,
    labelIds,
    completed: false,
    archivedAt: null,
    comments: [],
    attachments: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/** First-run content so the first board is never an empty void. */
export function createStarterWorkspace(): Workspace {
  const gettingStarted: Label = { id: randomUUID(), name: "Getting started", color: "blue" };
  const ideas: Label = { id: randomUUID(), name: "Ideas", color: "purple" };
  const urgent: Label = { id: randomUUID(), name: "Urgent", color: "red" };

  const welcome = emptyTask(
    "Welcome to TaskFlow",
    [
      "Task descriptions are **Markdown**, so you can use:",
      "",
      "- `**bold**`, `*italic*` and `~~strikethrough~~`",
      "- Bulleted and numbered lists",
      "- Tables, fenced code blocks and [links](https://commonmark.org/help/)",
      "",
      "> Drag a card between columns to change its status, drop it **onto** another",
      "> card to make it a subtask, or right-click it for keyboard-friendly commands.",
    ].join("\n"),
    [gettingStarted.id],
  );
  const attachments = emptyTask(
    "Try attachments, comments and labels",
    [
      "Open a card and you can:",
      "",
      "1. Drop files from Finder onto the **Attachments** area",
      "2. Add a **comment** — comments are Markdown too",
      "3. Pick **labels** — they are shared by every board",
      "",
      "Attached files are copied into TaskFlow's own library, so moving or deleting",
      "the original never breaks the card.",
    ].join("\n"),
    [gettingStarted.id, ideas.id],
  );
  const dropFile = emptyTask(
    "Drop a file from Finder onto this card's parent",
    "",
    [],
    attachments.id,
  );
  const writeComment = emptyTask("Write your first comment", "", [], attachments.id);

  return {
    version: 1,
    labels: [gettingStarted, ideas, urgent],
    smartLists: defaultSmartLists(),
    boards: [
      {
        id: randomUUID(),
        name: "Personal",
        createdAt: new Date().toISOString(),
        archivedAt: null,
        columns: [
          {
            id: randomUUID(),
            name: "To Do",
            tasks: [welcome, attachments, dropFile, writeComment],
          },
          { id: randomUUID(), name: "In Progress", tasks: [] },
          { id: randomUUID(), name: "Done", tasks: [] },
        ],
      },
    ],
  };
}
