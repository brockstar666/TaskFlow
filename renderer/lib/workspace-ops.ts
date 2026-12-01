/**
 * Pure, immutable transforms over the workspace document.
 *
 * Every board/column/task mutation in the UI goes through one of these so the
 * optimistic cache update and the persisted payload are always the same shape.
 *
 * Subtasks are ordinary cards marked with `parentId`. They may sit in any column of
 * their parent's board — a parent can have subtasks spread over several columns —
 * and nesting is one level deep, so a subtask never has subtasks of its own.
 *
 * Inside a column, cards belonging to the same parent are kept contiguous with the
 * parent first when it is there (`regroupColumn`), and the parent itself follows
 * its subtasks: it is moved to the furthest-along column that still holds an open
 * subtask (`syncParentColumn`).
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
    archivedAt: null,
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
  return { id: createId(), body, createdAt: nowIso(), editedAt: null };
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

/** This card's subtasks inside one column. */
export function subtasksOf(column: BoardColumn, taskId: string): Task[] {
  return column.tasks.filter((task) => task.parentId === taskId);
}

/** This card's subtasks anywhere on the board, in column order. */
export function subtasksOfBoard(board: Board, taskId: string): Task[] {
  return board.columns.flatMap((column) => column.tasks.filter((task) => task.parentId === taskId));
}

/**
 * Canonical order inside a column: cards that belong to the same parent are
 * contiguous, with the parent leading when it is in this column. A block whose
 * parent lives elsewhere keeps the position of its first subtask, which is where
 * the board draws its ghost parent.
 */
function regroupColumn(column: BoardColumn): BoardColumn {
  const blocks = new Map<string, Task[]>();
  for (const task of column.tasks) {
    const key = task.parentId ?? task.id;
    const block = blocks.get(key);
    if (block === undefined) blocks.set(key, [task]);
    else if (task.parentId === null) block.unshift(task);
    else block.push(task);
  }

  const tasks = [...blocks.values()].flat();
  return tasks.every((task, index) => task === column.tasks[index]) ? column : { ...column, tasks };
}

/** Update one task anywhere on a board, stamping `updatedAt`. */
function mapBoardTask(board: Board, taskId: string, update: (task: Task) => Task): Board {
  return mapColumns(board, (column) => {
    if (!column.tasks.some((task) => task.id === taskId)) return column;
    return {
      ...column,
      tasks: column.tasks.map((task) =>
        task.id === taskId ? { ...update(task), updatedAt: nowIso() } : task,
      ),
    };
  });
}

/**
 * Move a parent to the column its subtasks put it in.
 *
 * Subtasks may be spread over several columns, so the parent sits with the
 * furthest-along unfinished one — the rightmost column holding an open subtask —
 * and settles in the rightmost column its subtasks reach once they are all done. A
 * parent with no subtasks, or one already in the right place, is left alone.
 */
function syncParentColumn(board: Board, parentId: string): Board {
  const parentIndex = board.columns.findIndex((column) =>
    column.tasks.some((task) => task.id === parentId),
  );
  if (parentIndex === -1) return board;

  const parent = board.columns[parentIndex].tasks.find((task) => task.id === parentId);
  if (parent === undefined || parent.parentId !== null || parent.archivedAt !== null) return board;

  let openTarget = -1;
  let anyTarget = -1;
  board.columns.forEach((column, index) => {
    for (const task of column.tasks) {
      if (task.parentId !== parentId || task.archivedAt !== null) continue;
      anyTarget = index;
      if (!task.completed) openTarget = index;
    }
  });

  const targetIndex = openTarget !== -1 ? openTarget : anyTarget;
  if (targetIndex === -1 || targetIndex === parentIndex) return board;

  return {
    ...board,
    columns: board.columns.map((column, index) => {
      if (index === parentIndex) {
        return { ...column, tasks: column.tasks.filter((task) => task.id !== parentId) };
      }
      if (index !== targetIndex) return column;

      const tasks = [...column.tasks];
      const firstSubtask = tasks.findIndex((task) => task.parentId === parentId);
      tasks.splice(firstSubtask === -1 ? tasks.length : firstSubtask, 0, parent);
      return { ...column, tasks };
    }),
  };
}

/**
 * Where a subtask belongs in a column: after the block its siblings already form,
 * whether that block is led by the parent or by a ghost of it.
 */
function subtaskInsertIndex(tasks: Task[], parentId: string): number {
  let index = tasks.findIndex((task) => task.id === parentId);
  if (index === -1) {
    const firstSibling = tasks.findIndex((task) => task.parentId === parentId);
    if (firstSibling === -1) return tasks.length;
    index = firstSibling - 1;
  }

  let next = index + 1;
  while (next < tasks.length && tasks[next].parentId === parentId) next += 1;
  return next;
}

/** Add a subtask to `columnId`, which does not have to be the parent's column. */
export function addSubtask(
  workspace: Workspace,
  boardId: string,
  columnId: string,
  parentId: string,
  task: Task,
): Workspace {
  const added = mapColumn(workspace, boardId, columnId, (column) => {
    const tasks = [...column.tasks];
    tasks.splice(subtaskInsertIndex(tasks, parentId), 0, { ...task, parentId });
    return { ...column, tasks };
  });

  return mapBoard(added, boardId, (board) => syncParentColumn(board, parentId));
}

export interface TaskGroup {
  /** The card the group hangs off: a card in this column, or a parent from another. */
  task: Task;
  /** The group's subtasks in *this* column, after filtering. */
  subtasks: Task[];
  /** Every subtask of `task` on the board, for progress counts and menus. */
  allSubtasks: Task[];
  /** True when `task` lives in another column and is only drawn here for context. */
  ghost: boolean;
  /** The column the ghost parent actually sits in. */
  ghostColumn: string | null;
}

/**
 * The column's cards as groups: a card plus the subtasks of it that are in this
 * column, or — when a subtask sits away from its parent — a ghost of that parent
 * standing over the subtasks it has here.
 *
 * A group survives filtering when its parent matches, which brings its subtasks
 * along, or when only some subtasks match, in which case just those show. A subtask
 * whose parent is archived or gone stands in as its own group so it can never
 * become unreachable.
 */
export function visibleTaskGroups(
  board: Board,
  column: BoardColumn,
  matches: (task: Task) => boolean = () => true,
): TaskGroup[] {
  const groups: TaskGroup[] = [];
  const ghosted = new Set<string>();

  for (const task of column.tasks) {
    if (task.archivedAt !== null) continue;

    if (task.parentId === null) {
      const here = column.tasks.filter(
        (candidate) => candidate.parentId === task.id && candidate.archivedAt === null,
      );
      const allSubtasks = subtasksOfBoard(board, task.id).filter(
        (subtask) => subtask.archivedAt === null,
      );
      const shown = matches(task) ? here : here.filter(matches);
      if (matches(task) || shown.length > 0) {
        groups.push({ task, subtasks: shown, allSubtasks, ghost: false, ghostColumn: null });
      }
      continue;
    }

    const parentId = task.parentId;
    // The parent's own group already renders the subtasks it shares a column with.
    if (column.tasks.some((candidate) => candidate.id === parentId)) continue;
    if (ghosted.has(parentId)) continue;

    const located = findTask(board, parentId);
    if (located === undefined || located.task.archivedAt !== null) {
      if (matches(task)) {
        groups.push({ task, subtasks: [], allSubtasks: [], ghost: false, ghostColumn: null });
      }
      continue;
    }

    ghosted.add(parentId);
    const here = column.tasks.filter(
      (candidate) => candidate.parentId === parentId && candidate.archivedAt === null,
    );
    const shown = matches(located.task) ? here : here.filter(matches);
    if (shown.length === 0) continue;

    groups.push({
      task: located.task,
      subtasks: shown,
      allSubtasks: subtasksOfBoard(board, parentId).filter(
        (subtask) => subtask.archivedAt === null,
      ),
      ghost: true,
      ghostColumn: located.column.name,
    });
  }

  return groups;
}

/**
 * Where the block a group is drawn over starts in the column's real task list.
 *
 * A ghost group's card sits in another column, so its block is anchored on the
 * first subtask of that parent which is actually here. Drops are measured against
 * this, so a card dropped above a ghost lands before its subtasks rather than at
 * the end of the column.
 */
export function groupStartIndex(column: BoardColumn, group: TaskGroup): number {
  const anchorId = group.ghost
    ? column.tasks.find((task) => task.parentId === group.task.id && task.archivedAt === null)?.id
    : group.task.id;
  const index = column.tasks.findIndex((task) => task.id === anchorId);
  return index === -1 ? column.tasks.length : index;
}

/**
 * Whether `taskId` may become a subtask of `parentId`.
 *
 * Nesting stays one level deep and inside a single board, but not inside a single
 * column: the parent has to be a top-level card, and a card that already has
 * subtasks of its own cannot be nested.
 */
export function canNest(board: Board, taskId: string, parentId: string): boolean {
  if (taskId === parentId) return false;

  const moving = findTask(board, taskId);
  const parent = findTask(board, parentId);
  if (!moving || !parent) return false;
  if (parent.task.parentId !== null) return false;
  if (moving.task.parentId === parentId) return false;

  return subtasksOfBoard(board, taskId).length === 0;
}

/**
 * Make a card the subtask of another card.
 *
 * The card keeps its own column, because a parent may hold subtasks in several of
 * them; pass `targetColumnId` for the one case where it should travel — dropping a
 * card onto another card means landing in that card's column.
 */
export function makeSubtask(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  parentId: string,
  targetColumnId?: string,
): Workspace {
  const linked = mapBoard(workspace, boardId, (board) => {
    if (!canNest(board, taskId, parentId)) return board;

    return mapColumns(board, (column) => {
      if (!column.tasks.some((task) => task.id === taskId)) return column;
      return regroupColumn({
        ...column,
        tasks: column.tasks.map((task) =>
          task.id === taskId ? { ...task, parentId, updatedAt: nowIso() } : task,
        ),
      });
    });
  });
  if (linked === workspace) return workspace;

  const placed =
    targetColumnId === undefined
      ? linked
      : moveTask(linked, boardId, taskId, targetColumnId, Number.MAX_SAFE_INTEGER);

  return mapBoard(placed, boardId, (board) => syncParentColumn(board, parentId));
}

/** Turn a subtask back into a top-level card, where it already sits. */
export function promoteSubtask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  return mapBoard(workspace, boardId, (board) => {
    const located = findTask(board, taskId);
    if (located === undefined || located.task.parentId === null) return board;

    const formerParentId = located.task.parentId;
    const unlinked = mapColumns(board, (column) => {
      if (!column.tasks.some((candidate) => candidate.id === taskId)) return column;
      return regroupColumn({
        ...column,
        tasks: column.tasks.map((candidate) =>
          candidate.id === taskId
            ? { ...candidate, parentId: null, updatedAt: nowIso() }
            : candidate,
        ),
      });
    });

    return syncParentColumn(unlinked, formerParentId);
  });
}

/** A card's own id plus its subtasks', for clearing attachments before a delete. */
export function collectGroupIds(board: Board, taskId: string): string[] {
  return [taskId, ...subtasksOfBoard(board, taskId).map((task) => task.id)];
}

/** Archiving hides a card and its subtasks — in every column — without deleting them. */
export function archiveTask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  const timestamp = nowIso();
  return mapBoard(workspace, boardId, (board) => {
    const located = findTask(board, taskId);
    if (located === undefined) return board;

    const archived = mapColumns(board, (column) => {
      let changed = false;
      const tasks = column.tasks.map((task) => {
        const inGroup = task.id === taskId || task.parentId === taskId;
        if (!inGroup || task.archivedAt !== null) return task;
        changed = true;
        return { ...task, archivedAt: timestamp, updatedAt: timestamp };
      });

      return changed ? { ...column, tasks } : column;
    });

    const parentId = located.task.parentId;
    return parentId === null ? archived : syncParentColumn(archived, parentId);
  });
}

/**
 * Restore a card together with its subtasks. A restored subtask whose parent is
 * gone or still archived is promoted, so it always comes back somewhere visible.
 */
export function restoreTask(workspace: Workspace, boardId: string, taskId: string): Workspace {
  const timestamp = nowIso();
  return mapBoard(workspace, boardId, (board) => {
    const located = findTask(board, taskId);
    if (located === undefined) return board;

    const { task } = located;
    const parent = task.parentId === null ? undefined : findTask(board, task.parentId)?.task;
    const orphaned = task.parentId !== null && (parent === undefined || parent.archivedAt !== null);

    const restored = mapColumns(board, (column) => {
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

      return changed ? regroupColumn({ ...column, tasks }) : column;
    });

    const parentId = orphaned ? null : task.parentId;
    return parentId === null ? restored : syncParentColumn(restored, parentId);
  });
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
  const byId = new Map(
    board.columns.flatMap((column) => column.tasks.map((task) => [task.id, task] as const)),
  );

  return board.columns
    .flatMap((column) =>
      column.tasks
        .filter((task) => task.archivedAt !== null)
        .map((task) => ({
          column,
          task,
          parent: task.parentId === null ? null : (byId.get(task.parentId) ?? null),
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
 * A top-level card takes the subtasks sitting in its own column along; subtasks it
 * has elsewhere stay where they were put. A subtask travels alone and keeps its
 * link, and its parent then follows it. `regroupColumn` puts the cards back into
 * blocks afterwards, so a drop can never split a group.
 */
function moveTaskInBoard(
  board: Board,
  taskId: string,
  targetColumnId: string,
  targetIndex: number,
): Board {
  const source = board.columns.find((column) => column.tasks.some((task) => task.id === taskId));
  const target = board.columns.find((column) => column.id === targetColumnId);
  const moving = source?.tasks.find((task) => task.id === taskId);
  if (!source || !target || !moving) return board;

  const group: Task[] =
    moving.parentId === null ? [moving, ...subtasksOf(source, taskId)] : [moving];
  const groupIds = new Set(group.map((task) => task.id));
  const kept = target.tasks.filter((task) => !groupIds.has(task.id));

  // `targetIndex` counts the pre-move list, so discount anything lifted out before it.
  const cutoff = Math.max(0, Math.min(targetIndex, target.tasks.length));
  const removedBefore = target.tasks
    .slice(0, cutoff)
    .filter((task) => groupIds.has(task.id)).length;

  const insertAt = Math.max(0, Math.min(targetIndex - removedBefore, kept.length));

  if (source.id === target.id) {
    const movingIndex = target.tasks.findIndex((task) => task.id === taskId);
    const currentIndex = target.tasks
      .slice(0, movingIndex)
      .filter((task) => !groupIds.has(task.id)).length;
    if (currentIndex === insertAt) return board;
  }

  const tasks = [...kept];
  tasks.splice(
    insertAt,
    0,
    ...group.map((task) => (task.id === taskId ? { ...task, updatedAt: nowIso() } : task)),
  );

  const moved: Board = {
    ...board,
    columns: board.columns.map((column) => {
      if (column.id === target.id) return regroupColumn({ ...column, tasks });
      if (column.id !== source.id) return column;
      return regroupColumn({
        ...column,
        tasks: column.tasks.filter((task) => !groupIds.has(task.id)),
      });
    }),
  };

  return moving.parentId === null ? moved : syncParentColumn(moved, moving.parentId);
}

export function moveTask(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  targetColumnId: string,
  targetIndex: number,
): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    moveTaskInBoard(board, taskId, targetColumnId, targetIndex),
  );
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
 * Check or uncheck a card and let the board follow.
 *
 * Any card that gets checked moves to the end of the board's Done column, subtasks
 * included — a subtask is free to sit in a different column from its parent now, so
 * it no longer has to wait for the group. Checking a parent settles its subtasks so
 * a finished group never holds unfinished items, and finishing the last subtask
 * finishes the parent. Afterwards the parent is placed by `syncParentColumn`.
 *
 * Unchecking marks things open again and never moves a card back, because the
 * column it came from is not recorded — but a reopened subtask can still pull its
 * parent out of Done.
 */
export function setTaskCompleted(
  workspace: Workspace,
  boardId: string,
  taskId: string,
  completed: boolean,
): Workspace {
  return mapBoard(workspace, boardId, (board) => {
    const located = findTask(board, taskId);
    if (located === undefined) return board;

    const { task } = located;
    const timestamp = nowIso();
    const settleIds = new Set<string>([task.id]);
    if (task.parentId === null) {
      for (const subtask of subtasksOfBoard(board, task.id)) settleIds.add(subtask.id);
    }

    let next = mapColumns(board, (column) => {
      let changed = false;
      const tasks = column.tasks.map((candidate) => {
        if (!settleIds.has(candidate.id) || candidate.completed === completed) return candidate;
        changed = true;
        return { ...candidate, completed, updatedAt: timestamp };
      });
      return changed ? { ...column, tasks } : column;
    });

    const parentId = task.parentId;
    if (parentId !== null) {
      const allDone = subtasksOfBoard(board, parentId).every((sibling) =>
        sibling.id === task.id ? completed : sibling.completed,
      );
      const parent = findTask(next, parentId)?.task;
      if (parent !== undefined && parent.completed !== allDone) {
        next = mapBoardTask(next, parentId, (current) => ({ ...current, completed: allDone }));
        if (allDone) settleIds.add(parentId);
      }
    }

    const done = completed ? findDoneColumn(board) : undefined;
    if (done !== undefined) {
      for (const id of settleIds) {
        const location = findTask(next, id);
        // Archived cards are already off the board, so leave them where they sit.
        if (location === undefined || location.task.archivedAt !== null) continue;
        if (location.column.id === done.id) continue;
        next = moveTaskInBoard(next, id, done.id, Number.MAX_SAFE_INTEGER);
      }
    }

    return syncParentColumn(next, parentId ?? task.id);
  });
}

/** Split a column into its contiguous blocks of cards that share a parent. */
function taskBlocks(tasks: Task[]): Task[][] {
  const blocks: Task[][] = [];
  let key: string | null = null;

  for (const task of tasks) {
    const taskKey = task.parentId ?? task.id;
    const current = blocks[blocks.length - 1];
    if (current !== undefined && taskKey === key) {
      current.push(task);
      continue;
    }
    key = taskKey;
    blocks.push([task]);
  }

  return blocks;
}

/** Put a reordered set of siblings back, under their parent or their ghost. */
function withSubtasks(tasks: Task[], parentId: string, subtasks: Task[]): Task[] {
  const firstSibling = tasks.findIndex((task) => task.parentId === parentId);
  if (firstSibling === -1) return tasks;

  const rest = tasks.filter((task) => task.parentId !== parentId);
  const parentIndex = rest.findIndex((task) => task.id === parentId);

  const next = [...rest];
  next.splice(parentIndex === -1 ? firstSibling : parentIndex + 1, 0, ...subtasks);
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

/** Boards still in use, in sidebar order. */
export function activeBoards(workspace: Workspace): Board[] {
  return workspace.boards.filter((board) => board.archivedAt === null);
}

/**
 * Put a board away without deleting it. Its cards are untouched; it just leaves the
 * Boards list and stops counting toward filters and smart lists.
 */
export function archiveBoard(workspace: Workspace, boardId: string): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    board.archivedAt === null ? { ...board, archivedAt: nowIso() } : board,
  );
}

export function restoreBoard(workspace: Workspace, boardId: string): Workspace {
  return mapBoard(workspace, boardId, (board) =>
    board.archivedAt === null ? board : { ...board, archivedAt: null },
  );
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
