/**
 * Pure, immutable transforms over the workspace document.
 *
 * Every board/column/task mutation in the UI goes through one of these so the
 * optimistic cache update and the persisted payload are always the same shape.
 *
 * Subtasks are ordinary cards marked with `parentId`. They live in the same column
 * as their parent, a column's task list always keeps a parent immediately followed
 * by its own subtasks, and nesting is one level deep — a subtask never has
 * subtasks of its own.
 */

import { LABEL_COLORS } from "./labels";
import type { Board, BoardColumn, Label, LabelColor, Task, TaskComment, Workspace } from "./types";

/**
 * `crypto.randomUUID` needs a secure context, which the renderer is not guaranteed
 * to have, so ids are built from time plus randomness instead.
 */
export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createColumn(name: string): BoardColumn {
  return { id: createId(), name, tasks: [] };
}

export function createBoard(name: string): Board {
  return {
    id: createId(),
    name,
    createdAt: nowIso(),
    columns: [createColumn("To Do"), createColumn("In Progress"), createColumn("Done")],
  };
}

export function createTask(title: string, parentId: string | null = null): Task {
  const timestamp = nowIso();
  return {
    id: createId(),
    parentId,
    title,
    description: "",
    priority: "none",
    dueDate: null,
    labelIds: [],
    completed: false,
    archivedAt: null,
    comments: [],
    attachments: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createComment(body: string): TaskComment {
  return { id: createId(), body, createdAt: nowIso() };
}

export function findBoard(workspace: Workspace, boardId: string): Board | undefined {
  return workspace.boards.find((board) => board.id === boardId);
}

export interface TaskLocation {
  column: BoardColumn;
  task: Task;
}

export function findTask(board: Board, taskId: string): TaskLocation | undefined {
  for (const column of board.columns) {
    const task = column.tasks.find((candidate) => candidate.id === taskId);
    if (task) return { column, task };
  }
  return undefined;
}

/**
 * Identity is the signal that nothing changed: `useWorkspaceWriter` skips the save
 * when a recipe hands back the document it was given, so an operation that refuses
 * itself (an illegal nest, a card dropped where it already sits) has to return the
 * very same objects rather than equal copies.
 */
export function mapBoard(
  workspace: Workspace,
  boardId: string,
  update: (board: Board) => Board,
): Workspace {
  const boards = workspace.boards.map((board) => (board.id === boardId ? update(board) : board));
  return boards.every((board, index) => board === workspace.boards[index])
    ? workspace
    : { ...workspace, boards };
}

function mapColumns(board: Board, update: (column: BoardColumn) => BoardColumn): Board {
  const columns = board.columns.map(update);
  return columns.every((column, index) => column === board.columns[index])
    ? board
    : { ...board, columns };
}

export function mapColumn(
  workspace: Workspace,
  boardId: string,
  columnId: string,
  update: (column: BoardColumn) => BoardColumn,
): Workspace {
  return mapBoard(workspace, boardId, (board) => ({
    ...board,
    columns: board.columns.map((column) => (column.id === columnId ? update(column) : column)),
  }));
}

/** Update one task anywhere on the board and stamp `updatedAt`. */
export function mapTask(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  update: (task: Task) => Task,
): Workspace {
  const timestamp = nowIso();
  return mapBoard(workspace, boardId, (board) => ({
    ...board,
    columns: board.columns.map((column) => ({
      ...column,
      tasks: column.tasks.map((task) =>
        task.id === taskId ? { ...update(task), updatedAt: timestamp } : task,
      ),
    })),
  }));
}

export function addTask(
  workspace: Workspace,
  boardId: string,
  columnId: string,
  task: Task,
): Workspace {
  return mapColumn(workspace, boardId, columnId, (column) => ({
    ...column,
    tasks: [...column.tasks, task],
  }));
}

/** This card's subtasks, in board order. */
export function subtasksOf(column: BoardColumn, taskId: string): Task[] {
  return column.tasks.filter((task) => task.parentId === taskId);
}

/** Where a subtask belongs: directly after its parent's existing subtasks. */
function subtaskInsertIndex(tasks: Task[], parentId: string): number {
  const parentIndex = tasks.findIndex((task) => task.id === parentId);
  if (parentIndex === -1) return tasks.length;

  let index = parentIndex + 1;
  while (index < tasks.length && tasks[index].parentId === parentId) index += 1;
  return index;
}

export function addSubtask(
  workspace: Workspace,
  boardId: string,
  columnId: string,
  parentId: string,
  task: Task,
): Workspace {
  return mapColumn(workspace, boardId, columnId, (column) => {
    if (!column.tasks.some((candidate) => candidate.id === parentId)) return column;
    const tasks = [...column.tasks];
    tasks.splice(subtaskInsertIndex(tasks, parentId), 0, { ...task, parentId });
    return { ...column, tasks };
  });
}

export interface TaskGroup {
  task: Task;
  subtasks: Task[];
}

/**
 * The column's cards as groups of a top-level card plus its subtasks.
 *
 * A group survives filtering when its parent matches — its subtasks come along —
 * or when only some subtasks match, in which case just those show. A subtask whose
 * parent is archived stands in as its own group so it can never become
 * unreachable.
 */
export function visibleTaskGroups(
  column: BoardColumn,
  matches: (task: Task) => boolean = () => true,
): TaskGroup[] {
  const byId = new Map(column.tasks.map((task) => [task.id, task]));
  const groups: TaskGroup[] = [];

  for (const task of column.tasks) {
    if (task.archivedAt !== null) continue;
    if (task.parentId !== null) {
      const parent = byId.get(task.parentId);
      if (parent !== undefined && parent.archivedAt === null) continue;
    }

    const subtasks = column.tasks.filter(
      (candidate) => candidate.parentId === task.id && candidate.archivedAt === null,
    );

    if (matches(task)) {
      groups.push({ task, subtasks });
      continue;
    }

    const matched = subtasks.filter(matches);
    if (matched.length > 0) groups.push({ task, subtasks: matched });
  }

  return groups;
}

/**
 * Whether `taskId` may become a subtask of `parentId`.
 *
 * Nesting stays one level deep and inside a single board: the parent has to be a
 * top-level card, and a card that already has subtasks cannot be nested itself.
 */
export function canNest(board: Board, taskId: string, parentId: string): boolean {
  if (taskId === parentId) return false;

  const moving = findTask(board, taskId);
  const parent = findTask(board, parentId);
  if (!moving || !parent) return false;
  if (parent.task.parentId !== null) return false;
  if (moving.task.parentId === parentId) return false;

  return subtasksOf(moving.column, taskId).length === 0;
}

/** Make a card the subtask of another card, moving it to the parent's column. */
export function makeSubtask(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  parentId: string,
): Workspace {
  return mapBoard(workspace, boardId, (board) => {
    if (!canNest(board, taskId, parentId)) return board;

    const source = board.columns.find((column) => column.tasks.some((task) => task.id === taskId));
    const target = board.columns.find((column) =>
      column.tasks.some((task) => task.id === parentId),
    );
    const moving = source?.tasks.find((task) => task.id === taskId);
    if (!source || !target || !moving) return board;

    const nested: Task = { ...moving, parentId, updatedAt: nowIso() };

    return {
      ...board,
      columns: board.columns.map((column) => {
        const kept =
          column.id === source.id
            ? column.tasks.filter((task) => task.id !== taskId)
            : column.tasks;

        if (column.id !== target.id) {
          return kept === column.tasks ? column : { ...column, tasks: kept };
        }

        const tasks = [...kept];
        tasks.splice(subtaskInsertIndex(tasks, parentId), 0, nested);
        return { ...column, tasks };
      }),
    };
  });
}

/** Turn a subtask back into a top-level card, just after its former group. */
export function promoteSubtask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    mapColumns(board, (column) => {
      const task = column.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.parentId === null) return column;

      const tasks = column.tasks.filter((candidate) => candidate.id !== taskId);
      tasks.splice(subtaskInsertIndex(tasks, task.parentId), 0, {
        ...task,
        parentId: null,
        updatedAt: nowIso(),
      });
      return { ...column, tasks };
    }),
  );
}

/** A card's own id plus its subtasks', for clearing attachments before a delete. */
export function collectGroupIds(board: Board, taskId: string): string[] {
  const location = findTask(board, taskId);
  if (!location) return [taskId];
  return [taskId, ...subtasksOf(location.column, taskId).map((task) => task.id)];
}

/** Archiving hides a card and its subtasks without deleting them or their files. */
export function archiveTask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  const timestamp = nowIso();
  return mapBoard(workspace, boardId, (board) =>
    mapColumns(board, (column) => {
      if (!column.tasks.some((task) => task.id === taskId)) return column;

      let changed = false;
      const tasks = column.tasks.map((task) => {
        const inGroup = task.id === taskId || task.parentId === taskId;
        if (!inGroup || task.archivedAt !== null) return task;
        changed = true;
        return { ...task, archivedAt: timestamp, updatedAt: timestamp };
      });

      return changed ? { ...column, tasks } : column;
    }),
  );
}

/**
 * Restore a card together with its subtasks. A restored subtask whose parent is
 * gone or still archived is promoted, so it always comes back somewhere visible.
 */
export function restoreTask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  const timestamp = nowIso();
  return mapBoard(workspace, boardId, (board) =>
    mapColumns(board, (column) => {
      const task = column.tasks.find((candidate) => candidate.id === taskId);
      if (!task) return column;

      const parent =
        task.parentId === null
          ? undefined
          : column.tasks.find((candidate) => candidate.id === task.parentId);
      const orphaned =
        task.parentId !== null && (parent === undefined || parent.archivedAt !== null);

      let changed = false;
      const tasks = column.tasks.map((candidate) => {
        if (candidate.id === taskId) {
          if (candidate.archivedAt === null && !orphaned) return candidate;
          changed = true;
          return {
            ...candidate,
            archivedAt: null,
            parentId: orphaned ? null : candidate.parentId,
            updatedAt: timestamp,
          };
        }
        if (candidate.parentId === taskId && candidate.archivedAt !== null) {
          changed = true;
          return { ...candidate, archivedAt: null, updatedAt: timestamp };
        }
        return candidate;
      });

      return changed ? { ...column, tasks } : column;
    }),
  );
}

/** Archive every not-yet-archived card in one column, subtasks included. */
export function archiveColumnTasks(
  workspace: Workspace,
  boardId: string,
  columnId: string,
): Workspace {
  const timestamp = nowIso();
  return mapColumn(workspace, boardId, columnId, (column) => ({
    ...column,
    tasks: column.tasks.map((task) =>
      task.archivedAt === null ? { ...task, archivedAt: timestamp, updatedAt: timestamp } : task,
    ),
  }));
}

export interface ArchivedTask {
  column: BoardColumn;
  task: Task;
  parent: Task | null;
}

/** Every archived card on the board, most recently archived first. */
export function collectArchivedTasks(board: Board): ArchivedTask[] {
  return board.columns
    .flatMap((column) =>
      column.tasks
        .filter((task) => task.archivedAt !== null)
        .map((task) => ({
          column,
          task,
          parent:
            task.parentId === null
              ? null
              : (column.tasks.find((candidate) => candidate.id === task.parentId) ?? null),
        })),
    )
    .sort((a, b) => (b.task.archivedAt ?? "").localeCompare(a.task.archivedAt ?? ""));
}

/** Deleting a card deletes its subtasks with it. */
export function removeTask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    mapColumns(board, (column) => {
      const tasks = column.tasks.filter((task) => task.id !== taskId && task.parentId !== taskId);
      return tasks.length === column.tasks.length ? column : { ...column, tasks };
    }),
  );
}

/**
 * Move a card to `targetColumnId` at `targetIndex`, where the index refers to the
 * column's task list *before* the move (which is what a drop position describes).
 *
 * A column position is a top-level position: the card's subtasks travel with it, a
 * subtask dropped at one is promoted, and the insert point slides past any
 * subtasks so a parent is never separated from its own.
 */
export function moveTask(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  targetColumnId: string,
  targetIndex: number,
): Workspace {
  return mapBoard(workspace, boardId, (board) => {
    const source = board.columns.find((column) => column.tasks.some((task) => task.id === taskId));
    const target = board.columns.find((column) => column.id === targetColumnId);
    const moving = source?.tasks.find((task) => task.id === taskId);
    if (!source || !target || !moving) return board;

    const group: Task[] = [
      { ...moving, parentId: null, updatedAt: nowIso() },
      ...subtasksOf(source, taskId),
    ];
    const groupIds = new Set(group.map((task) => task.id));
    const kept = target.tasks.filter((task) => !groupIds.has(task.id));

    // `targetIndex` counts the pre-move list, so discount anything lifted out before it.
    const cutoff = Math.max(0, Math.min(targetIndex, target.tasks.length));
    const removedBefore = target.tasks
      .slice(0, cutoff)
      .filter((task) => groupIds.has(task.id)).length;

    let insertAt = Math.max(0, Math.min(targetIndex - removedBefore, kept.length));
    while (insertAt < kept.length && kept[insertAt].parentId !== null) insertAt += 1;

    if (source.id === target.id && moving.parentId === null) {
      const movingIndex = target.tasks.findIndex((task) => task.id === taskId);
      const currentIndex = target.tasks
        .slice(0, movingIndex)
        .filter((task) => !groupIds.has(task.id)).length;
      if (currentIndex === insertAt) return board;
    }

    const tasks = [...kept];
    tasks.splice(insertAt, 0, ...group);

    return {
      ...board,
      columns: board.columns.map((column) => {
        if (column.id === target.id) return { ...column, tasks };
        if (column.id !== source.id) return column;
        return { ...column, tasks: column.tasks.filter((task) => !groupIds.has(task.id)) };
      }),
    };
  });
}

const DONE_COLUMN_NAMES = new Set(["done", "complete", "completed"]);

/**
 * The column completed cards move to, or `undefined` when the board has none.
 * Matched by name so a board needs no setting up first.
 */
export function findDoneColumn(board: Board): BoardColumn | undefined {
  return board.columns.find((column) => DONE_COLUMN_NAMES.has(column.name.trim().toLowerCase()));
}

/**
 * Check or uncheck a card and let the board follow: a completed top-level card
 * moves to the end of the board's Done column and carries its subtasks along,
 * and checking a parent settles its subtasks so a finished group never holds
 * unfinished items.
 *
 * A subtask never travels on its own — it has to stay in its parent's column for
 * nesting to hold — so completing the last subtask completes the parent instead,
 * which moves the whole group. Unchecking marks things open again but never moves
 * a card back, because the column it came from is not recorded.
 */
export function setTaskCompleted(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  completed: boolean,
): Workspace {
  const board = findBoard(workspace, boardId);
  const located = board ? findTask(board, taskId) : undefined;
  if (!board || !located) return workspace;

  const { task, column } = located;
  const timestamp = nowIso();
  const cascadeIds = new Set(
    task.parentId === null ? subtasksOf(column, task.id).map((subtask) => subtask.id) : [],
  );

  let next = mapColumn(workspace, boardId, column.id, (target) => ({
    ...target,
    tasks: target.tasks.map((current) => {
      if (current.id === task.id) return { ...current, completed, updatedAt: timestamp };
      if (!cascadeIds.has(current.id) || current.completed === completed) return current;
      return { ...current, completed, updatedAt: timestamp };
    }),
  }));

  // The card whose group travels: this card, or the parent it just finished off.
  let movingId = task.parentId === null ? task.id : null;

  if (task.parentId !== null) {
    const parentId = task.parentId;
    const parent = column.tasks.find((candidate) => candidate.id === parentId);
    const allDone = subtasksOf(column, parentId).every((sibling) =>
      sibling.id === task.id ? completed : sibling.completed,
    );
    if (parent !== undefined && parent.completed !== allDone) {
      next = mapTask(next, boardId, parentId, (current) => ({ ...current, completed: allDone }));
    }
    if (allDone) movingId = parentId;
  }

  if (!completed || movingId === null) return next;

  const done = findDoneColumn(board);
  if (done === undefined || done.id === column.id) return next;

  // Archived cards are already off the board, so leave them where they sit.
  const moving = column.tasks.find((candidate) => candidate.id === movingId);
  if (moving === undefined || moving.archivedAt !== null) return next;

  const target = findBoard(next, boardId)?.columns.find((candidate) => candidate.id === done.id);
  if (target === undefined) return next;

  return moveTask(next, boardId, movingId, done.id, target.tasks.length);
}

/** Split a column into blocks of a card plus the subtasks that follow it. */
function taskBlocks(tasks: Task[]): Task[][] {
  const blocks: Task[][] = [];
  for (const task of tasks) {
    const current = blocks[blocks.length - 1];
    if (task.parentId !== null && current !== undefined && current[0].id === task.parentId) {
      current.push(task);
      continue;
    }
    blocks.push([task]);
  }
  return blocks;
}

function withSubtasks(tasks: Task[], parentId: string, subtasks: Task[]): Task[] {
  const rest = tasks.filter((task) => task.parentId !== parentId);
  const parentIndex = rest.findIndex((task) => task.id === parentId);
  if (parentIndex === -1) return tasks;

  const next = [...rest];
  next.splice(parentIndex + 1, 0, ...subtasks);
  return next;
}

/**
 * Nudge a card up or down inside its column: a top-level card steps over whole
 * groups, a subtask moves among its siblings.
 */
export function moveTaskWithin(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  delta: number,
): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    mapColumns(board, (column) => {
      const task = column.tasks.find((candidate) => candidate.id === taskId);
      if (!task) return column;

      if (task.parentId !== null) {
        const siblings = subtasksOf(column, task.parentId);
        const index = siblings.findIndex((candidate) => candidate.id === taskId);
        const destination = index + delta;
        if (index === -1 || destination < 0 || destination >= siblings.length) return column;

        const reordered = [...siblings];
        const [moved] = reordered.splice(index, 1);
        reordered.splice(destination, 0, moved);
        return { ...column, tasks: withSubtasks(column.tasks, task.parentId, reordered) };
      }

      const blocks = taskBlocks(column.tasks);
      const index = blocks.findIndex((block) => block[0].id === taskId);
      const destination = index + delta;
      if (index === -1 || destination < 0 || destination >= blocks.length) return column;

      const reordered = [...blocks];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(destination, 0, moved);
      return { ...column, tasks: reordered.flat() };
    }),
  );
}

export function moveColumn(
  workspace: Workspace,
  boardId: string,
  columnId: string,
  delta: number,
): Workspace {
  return mapBoard(workspace, boardId, (board) => {
    const index = board.columns.findIndex((column) => column.id === columnId);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= board.columns.length) return board;

    const columns = [...board.columns];
    const [moved] = columns.splice(index, 1);
    columns.splice(target, 0, moved);
    return { ...board, columns };
  });
}

export function removeColumn(workspace: Workspace, boardId: string, columnId: string): Workspace {
  return mapBoard(workspace, boardId, (board) => ({
    ...board,
    columns: board.columns.filter((column) => column.id !== columnId),
  }));
}

export function removeBoard(workspace: Workspace, boardId: string): Workspace {
  return { ...workspace, boards: workspace.boards.filter((board) => board.id !== boardId) };
}

export function createLabel(name: string, color: LabelColor): Label {
  return { id: createId(), name: name.trim().slice(0, 40), color };
}

/** Pick the least-used palette color so a new label stays visually distinct. */
export function nextLabelColor(labels: Label[]): LabelColor {
  const usage = new Map<LabelColor, number>(LABEL_COLORS.map((color) => [color, 0]));
  for (const label of labels) {
    usage.set(label.color, (usage.get(label.color) ?? 0) + 1);
  }
  return LABEL_COLORS.reduce(
    (best, color) => ((usage.get(color) ?? 0) < (usage.get(best) ?? 0) ? color : best),
    LABEL_COLORS[0],
  );
}

/** Look up a card's labels in the shared palette, skipping ids that no longer exist. */
export function resolveLabels(labels: Label[], labelIds: string[]): Label[] {
  return labelIds
    .map((id) => labels.find((label) => label.id === id))
    .filter((label): label is Label => label !== undefined);
}

export function addLabel(workspace: Workspace, label: Label): Workspace {
  return { ...workspace, labels: [...workspace.labels, label] };
}

export function updateLabel(
  workspace: Workspace,
  labelId: string,
  update: (label: Label) => Label,
): Workspace {
  return {
    ...workspace,
    labels: workspace.labels.map((label) => (label.id === labelId ? update(label) : label)),
  };
}

/** Deleting a label also takes it off every card on every board. */
export function removeLabel(workspace: Workspace, labelId: string): Workspace {
  return {
    ...workspace,
    labels: workspace.labels.filter((label) => label.id !== labelId),
    boards: workspace.boards.map((board) => ({
      ...board,
      columns: board.columns.map((column) => ({
        ...column,
        tasks: column.tasks.map((task) =>
          task.labelIds.includes(labelId)
            ? { ...task, labelIds: task.labelIds.filter((id) => id !== labelId) }
            : task,
        ),
      })),
    })),
  };
}

export function toggleTaskLabel(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  labelId: string,
): Workspace {
  return mapTask(workspace, boardId, taskId, (task) => ({
    ...task,
    labelIds: task.labelIds.includes(labelId)
      ? task.labelIds.filter((id) => id !== labelId)
      : [...task.labelIds, labelId],
  }));
}

/** How many cards across the whole workspace carry this label. */
export function countTasksWithLabel(workspace: Workspace, labelId: string): number {
  return workspace.boards.reduce(
    (total, board) =>
      total +
      board.columns.reduce(
        (boardTotal, column) =>
          boardTotal + column.tasks.filter((task) => task.labelIds.includes(labelId)).length,
        0,
      ),
    0,
  );
}

export function collectTaskIds(board: Board): string[] {
  return board.columns.flatMap((column) => column.tasks.map((task) => task.id));
}

export function matchesQuery(task: Task, query: string, labels: Label[] = []): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  return (
    task.title.toLowerCase().includes(needle) ||
    task.description.toLowerCase().includes(needle) ||
    labels.some((label) => label.name.toLowerCase().includes(needle))
  );
}
