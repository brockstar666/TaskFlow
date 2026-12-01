#!/usr/bin/env node
// mcp/server.mjs — MCP tools over TaskFlow's saved boards, cards and labels.
//
// Runs as a standalone Node process, so it works whether or not TaskFlow is open.
// Writes land in the same workspace.json the app reads; an open app picks them up
// when its window regains focus.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { readJsonFile, resolveDataDir, writeJsonFile } from "./glaze-data.mjs";

const dataDir = resolveDataDir();

if (process.argv.includes("--print-data-dir")) {
  process.stdout.write(`${dataDir}\n`);
  process.exit(0);
}

const FILE_NAME = "workspace.json";
const MAX_RESULTS = 100;
const PRIORITIES = ["none", "low", "medium", "high"];
const LABEL_COLORS = ["blue", "green", "yellow", "orange", "red", "purple", "magenta"];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LABEL_NAME = 40;

// Attachment files live beside the app's own, in `<dataDir>/attachments/<cardId>/`.
const ATTACHMENTS_ROOT = path.join(dataDir, "attachments");
const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;
const UNSAFE_NAME_CHARS = new Set(["/", "\\", ":"]);

/** A tool failure that should be reported to the client instead of written to disk. */
class ToolError extends Error {}

function nowIso() {
  return new Date().toISOString();
}

function text(value) {
  const body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text", text: body }] };
}

function readWorkspace() {
  const workspace = readJsonFile(dataDir, FILE_NAME, { version: 1, labels: [], boards: [] });
  workspace.labels ??= [];
  workspace.boards ??= [];
  return workspace;
}

function writeWorkspace(workspace) {
  const next = { version: 1, labels: workspace.labels };
  // Smart lists are the app's own; pass them through untouched, and leave the key
  // absent when it has never been written so the app can still seed its examples.
  if (workspace.smartLists !== undefined) next.smartLists = workspace.smartLists;
  next.boards = workspace.boards;
  writeJsonFile(dataDir, FILE_NAME, next);
}

let queue = Promise.resolve();

/**
 * Run one tool body against the workspace, serialized against every other tool.
 *
 * Each cycle rewrites the whole document and MCP clients may call tools
 * concurrently, so unsynchronized handlers would read the same starting state and
 * silently drop each other's changes.
 */
function withWorkspace(apply, { write }) {
  const run = queue.then(() => {
    const workspace = readWorkspace();
    const result = apply(workspace);
    if (write) writeWorkspace(workspace);
    return result;
  });

  queue = run.then(
    () => undefined,
    () => undefined,
  );

  return run.catch((error) => {
    if (error instanceof ToolError) {
      return { content: [{ type: "text", text: error.message }], isError: true };
    }
    throw error;
  });
}

function query(apply) {
  return withWorkspace(apply, { write: false });
}

function mutate(apply) {
  return withWorkspace(apply, { write: true });
}

/** Boards, columns and labels may be addressed by id or by name. */
function findByRef(items, ref) {
  const needle = ref.trim().toLowerCase();
  return (
    items.find((item) => item.id === ref) ??
    items.find((item) => item.name.toLowerCase() === needle)
  );
}

function listNames(items) {
  return items.map((item) => item.name).join(", ") || "(none)";
}

function requireBoard(workspace, ref) {
  const board = findByRef(workspace.boards, ref);
  if (!board) {
    throw new ToolError(
      `No board named "${ref}". Available boards: ${listNames(workspace.boards)}`,
    );
  }
  return board;
}

function requireColumn(board, ref) {
  const columns = board.columns ?? [];
  const column = findByRef(columns, ref);
  if (!column) {
    throw new ToolError(
      `No column named "${ref}" on "${board.name}". Columns: ${listNames(columns)}`,
    );
  }
  return column;
}

function requireLabel(workspace, ref) {
  const label = findByRef(workspace.labels, ref);
  if (!label) {
    throw new ToolError(`No label named "${ref}". Existing labels: ${listNames(workspace.labels)}`);
  }
  return label;
}

function locateCard(workspace, cardId) {
  for (const board of workspace.boards) {
    for (const column of board.columns ?? []) {
      const index = (column.tasks ?? []).findIndex((task) => task.id === cardId);
      if (index !== -1) return { board, column, task: column.tasks[index], index };
    }
  }
  throw new ToolError(`No card with id "${cardId}". Use list_cards or search_cards to find one.`);
}

function labelNamesFor(workspace, task) {
  return (task.labelIds ?? [])
    .map((id) => workspace.labels.find((label) => label.id === id)?.name)
    .filter((name) => name !== undefined);
}

/** Resolve label names or ids to ids, rejecting any that do not exist yet. */
function resolveLabelIds(workspace, refs) {
  const ids = [];
  const missing = [];
  for (const ref of refs) {
    const label = findByRef(workspace.labels, ref);
    if (!label) missing.push(ref);
    else if (!ids.includes(label.id)) ids.push(label.id);
  }
  if (missing.length > 0) {
    throw new ToolError(
      `Unknown label(s): ${missing.join(", ")}. Existing labels: ${listNames(workspace.labels)}. ` +
        "Create one with create_label first.",
    );
  }
  return ids;
}

function cardSummary(workspace, board, column, task) {
  const parent = parentOfBoard(board, task);
  return {
    id: task.id,
    title: task.title,
    board: board.name,
    column: column.name,
    parent: parent === undefined ? null : parent.title,
    subtaskCount: childrenOfBoard(board, task.id).length,
    priority: task.priority ?? "none",
    dueDate: task.dueDate ?? null,
    labels: labelNamesFor(workspace, task),
    completed: Boolean(task.completed),
    completedAt: task.completedAt ?? null,
    archived: task.archivedAt != null,
    commentCount: (task.comments ?? []).length,
    attachmentCount: (task.attachments ?? []).length,
  };
}

function cardDetail(workspace, board, column, task) {
  return {
    ...cardSummary(workspace, board, column, task),
    parentId: task.parentId ?? null,
    subtasks: childrenOfBoard(board, task.id).map((subtask) => ({
      id: subtask.id,
      title: subtask.title,
      // Subtasks may sit in columns of their own, so each one says where it is.
      column: findCardOnBoard(board, subtask.id)?.column.name ?? column.name,
      completed: Boolean(subtask.completed),
      archived: subtask.archivedAt != null,
    })),
    description: task.description ?? "",
    createdAt: task.createdAt ?? null,
    updatedAt: task.updatedAt ?? null,
    archivedAt: task.archivedAt ?? null,
    comments: (task.comments ?? []).map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt,
      editedAt: comment.editedAt ?? null,
    })),
    attachments: (task.attachments ?? []).map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      size: attachment.size,
      addedAt: attachment.addedAt,
    })),
  };
}

function leastUsedColor(workspace) {
  const usage = new Map(LABEL_COLORS.map((color) => [color, 0]));
  for (const label of workspace.labels) {
    usage.set(label.color, (usage.get(label.color) ?? 0) + 1);
  }
  return LABEL_COLORS.reduce(
    (best, color) => ((usage.get(color) ?? 0) < (usage.get(best) ?? 0) ? color : best),
    LABEL_COLORS[0],
  );
}

function countCardsWithLabel(workspace, labelId) {
  let total = 0;
  for (const board of workspace.boards) {
    for (const column of board.columns ?? []) {
      for (const task of column.tasks ?? []) {
        if ((task.labelIds ?? []).includes(labelId)) total += 1;
      }
    }
  }
  return total;
}

function sanitizeFileName(name) {
  const cleaned = Array.from(name)
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || UNSAFE_NAME_CHARS.has(character) ? "-" : character;
    })
    .join("")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "attachment";
}

function formatMegabytes(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function expandHome(target) {
  if (target === "~") return os.homedir();
  if (target.startsWith("~/")) return path.join(os.homedir(), target.slice(2));
  return target;
}

/** Never delete anything outside our own attachments folder, whatever a card claims. */
function assertManagedPath(candidate) {
  const resolved = path.resolve(candidate);
  if (resolved !== ATTACHMENTS_ROOT && !resolved.startsWith(ATTACHMENTS_ROOT + path.sep)) {
    throw new ToolError("Refusing to touch a file outside the TaskFlow attachments folder");
  }
  return resolved;
}

function clearCardAttachments(cardId) {
  fs.rmSync(assertManagedPath(path.join(ATTACHMENTS_ROOT, cardId)), {
    force: true,
    recursive: true,
  });
}

function boardTasks(board) {
  return (board.columns ?? []).flatMap((column) => column.tasks ?? []);
}

function requireFreeBoardName(workspace, name, exceptId) {
  const clash = workspace.boards.find(
    (board) => board.id !== exceptId && board.name.toLowerCase() === name.toLowerCase(),
  );
  if (clash) throw new ToolError(`A board named "${clash.name}" already exists.`);
}

function requireFreeColumnName(board, name, exceptId) {
  const clash = (board.columns ?? []).find(
    (column) => column.id !== exceptId && column.name.toLowerCase() === name.toLowerCase(),
  );
  if (clash) throw new ToolError(`"${board.name}" already has a column named "${clash.name}".`);
}

function insert(column, task, position) {
  column.tasks ??= [];
  if (position === "top") column.tasks.unshift(task);
  else column.tasks.push(task);
}

/**
 * Subtasks are ordinary cards marked with `parentId`. They may sit in any column of
 * their parent's board — one card can have subtasks spread across several — and
 * nesting is only one level deep. The parent follows them: it is kept in the
 * furthest-along column that still holds an open subtask.
 */
function childrenOf(column, parentId) {
  return (column.tasks ?? []).filter((task) => task.parentId === parentId);
}

function childrenOfBoard(board, parentId) {
  return (board.columns ?? []).flatMap((column) =>
    (column.tasks ?? []).filter((task) => task.parentId === parentId),
  );
}

function findCardOnBoard(board, cardId) {
  for (const column of board.columns ?? []) {
    const task = (column.tasks ?? []).find((candidate) => candidate.id === cardId);
    if (task) return { column, task };
  }
  return undefined;
}

function parentOfBoard(board, task) {
  if (task.parentId == null) return undefined;
  return findCardOnBoard(board, task.parentId)?.task;
}

/**
 * Where a subtask belongs in a column: after the block its siblings already form,
 * whether that block is led by the parent or stands on its own.
 */
function subtaskInsertIndex(tasks, parentId) {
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

/**
 * Move a parent to the column its subtasks put it in: the rightmost column holding
 * an open subtask, or the rightmost one they reach once they are all complete.
 * Mutates the board, like every other write in this server.
 */
function syncParentColumn(board, parentId) {
  const columns = board.columns ?? [];
  const parentIndex = columns.findIndex((column) =>
    (column.tasks ?? []).some((task) => task.id === parentId),
  );
  if (parentIndex === -1) return;

  const parent = (columns[parentIndex].tasks ?? []).find((task) => task.id === parentId);
  if (!parent || parent.parentId != null || parent.archivedAt != null) return;

  let openTarget = -1;
  let anyTarget = -1;
  columns.forEach((column, index) => {
    for (const task of column.tasks ?? []) {
      if (task.parentId !== parentId || task.archivedAt != null) continue;
      anyTarget = index;
      if (!task.completed) openTarget = index;
    }
  });

  const targetIndex = openTarget !== -1 ? openTarget : anyTarget;
  if (targetIndex === -1 || targetIndex === parentIndex) return;

  columns[parentIndex].tasks = (columns[parentIndex].tasks ?? []).filter(
    (task) => task.id !== parentId,
  );

  const target = columns[targetIndex];
  target.tasks ??= [];
  const firstSibling = target.tasks.findIndex((task) => task.parentId === parentId);
  target.tasks.splice(firstSibling === -1 ? target.tasks.length : firstSibling, 0, parent);
}

const server = new McpServer({ name: "taskflow", version: "1.0.0" });

server.registerTool(
  "list_boards",
  {
    title: "List boards",
    description: "List every board with its columns and how many cards each column holds.",
    inputSchema: {},
  },
  async () =>
    query((workspace) =>
      text(
        workspace.boards.map((board) => ({
          id: board.id,
          name: board.name,
          archived: board.archivedAt != null,
          columns: (board.columns ?? []).map((column) => ({
            name: column.name,
            cards: (column.tasks ?? []).filter((task) => task.archivedAt == null).length,
            archived: (column.tasks ?? []).filter((task) => task.archivedAt != null).length,
          })),
        })),
      ),
    ),
);

server.registerTool(
  "list_cards",
  {
    title: "List cards",
    description: `List cards on a board in column order. Returns at most ${MAX_RESULTS} cards; archived cards are excluded unless requested.`,
    inputSchema: {
      board: z.string().describe("Board name or id"),
      column: z.string().optional().describe("Only cards in this column"),
      label: z.string().optional().describe("Only cards carrying this label"),
      include_archived: z.boolean().optional(),
      include_completed: z.boolean().optional(),
      include_subtasks: z
        .boolean()
        .optional()
        .describe("Defaults to true; subtasks are listed right after their parent"),
      limit: z.number().int().positive().optional(),
    },
  },
  async ({ board, column, label, include_archived, include_completed, include_subtasks, limit }) =>
    query((workspace) => {
      const target = requireBoard(workspace, board);
      const columns =
        column === undefined ? (target.columns ?? []) : [requireColumn(target, column)];
      const labelId = label === undefined ? undefined : requireLabel(workspace, label).id;

      const cap = Math.min(limit ?? MAX_RESULTS, MAX_RESULTS);
      const cards = [];
      for (const current of columns) {
        for (const task of current.tasks ?? []) {
          if (cards.length >= cap) break;
          if (task.archivedAt != null && include_archived !== true) continue;
          if (task.completed && include_completed === false) continue;
          if (task.parentId != null && include_subtasks === false) continue;
          if (labelId !== undefined && !(task.labelIds ?? []).includes(labelId)) continue;
          cards.push(cardSummary(workspace, target, current, task));
        }
      }

      return text({ board: target.name, count: cards.length, cards });
    }),
);

server.registerTool(
  "get_card",
  {
    title: "Get card",
    description: "Get one card in full: description, labels, comments and attachment names.",
    inputSchema: { card_id: z.string() },
  },
  async ({ card_id }) =>
    query((workspace) => {
      const { board, column, task } = locateCard(workspace, card_id);
      return text(cardDetail(workspace, board, column, task));
    }),
);

server.registerTool(
  "search_cards",
  {
    title: "Search cards",
    description: `Search every board by card title, description and label name. Returns at most ${MAX_RESULTS} matches.`,
    inputSchema: {
      query: z.string().min(1),
      include_archived: z.boolean().optional(),
      limit: z.number().int().positive().optional(),
    },
  },
  async ({ query: searchText, include_archived, limit }) =>
    query((workspace) => {
      const needle = searchText.trim().toLowerCase();
      const cap = Math.min(limit ?? MAX_RESULTS, MAX_RESULTS);
      const matches = [];

      for (const board of workspace.boards) {
        for (const column of board.columns ?? []) {
          for (const task of column.tasks ?? []) {
            if (matches.length >= cap) break;
            if (task.archivedAt != null && include_archived !== true) continue;
            const haystack = [
              task.title ?? "",
              task.description ?? "",
              ...labelNamesFor(workspace, task),
            ]
              .join("\n")
              .toLowerCase();
            if (!haystack.includes(needle)) continue;
            matches.push(cardSummary(workspace, board, column, task));
          }
        }
      }

      return text({ query: searchText, count: matches.length, cards: matches });
    }),
);

server.registerTool(
  "list_labels",
  {
    title: "List labels",
    description: "List the shared labels, with each one's color and how many cards use it.",
    inputSchema: {},
  },
  async () =>
    query((workspace) =>
      text(
        workspace.labels.map((label) => ({
          id: label.id,
          name: label.name,
          color: label.color,
          cards: countCardsWithLabel(workspace, label.id),
        })),
      ),
    ),
);

server.registerTool(
  "create_label",
  {
    title: "Create label",
    description: "Add a label to the shared palette, available to cards on every board.",
    inputSchema: {
      name: z.string().min(1),
      color: z.enum(LABEL_COLORS).optional(),
    },
  },
  async ({ name, color }) =>
    mutate((workspace) => {
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new ToolError("A label needs a name.");

      const existing = workspace.labels.find(
        (label) => label.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (existing) throw new ToolError(`A label named "${existing.name}" already exists.`);

      const label = {
        id: randomUUID(),
        name: trimmed.slice(0, MAX_LABEL_NAME),
        color: color ?? leastUsedColor(workspace),
      };
      workspace.labels.push(label);
      return text(`Created label "${label.name}" (${label.color}) with id ${label.id}`);
    }),
);

server.registerTool(
  "update_label",
  {
    title: "Update label",
    description: "Rename or recolor a label. Cards keep the label either way.",
    inputSchema: {
      label: z.string().describe("Label name or id"),
      name: z.string().min(1).optional(),
      color: z.enum(LABEL_COLORS).optional(),
    },
  },
  async ({ label, name, color }) =>
    mutate((workspace) => {
      const target = requireLabel(workspace, label);
      const changed = [];

      if (name !== undefined) {
        const trimmed = name.trim().slice(0, MAX_LABEL_NAME);
        if (trimmed.length === 0) throw new ToolError("A label needs a name.");
        const clash = workspace.labels.find(
          (entry) => entry.id !== target.id && entry.name.toLowerCase() === trimmed.toLowerCase(),
        );
        if (clash) throw new ToolError(`A label named "${clash.name}" already exists.`);
        changed.push(`renamed "${target.name}" to "${trimmed}"`);
        target.name = trimmed;
      }
      if (color !== undefined) {
        target.color = color;
        changed.push(`recolored ${color}`);
      }

      if (changed.length === 0) {
        throw new ToolError("Nothing to update — pass a name, a color, or both.");
      }
      return text(`Updated label: ${changed.join(", ")}`);
    }),
);

server.registerTool(
  "delete_label",
  {
    title: "Delete label",
    description:
      "Delete a label from the shared palette and unassign it from every card on every board.",
    inputSchema: {
      label: z.string().describe("Label name or id"),
      confirm: z.boolean().optional().describe("Required when cards still carry the label"),
    },
  },
  async ({ label, confirm }) =>
    mutate((workspace) => {
      const target = requireLabel(workspace, label);
      const used = countCardsWithLabel(workspace, target.id);
      if (used > 0 && confirm !== true) {
        throw new ToolError(
          `"${target.name}" is on ${used} card(s). Call again with confirm: true to delete it and take it off them.`,
        );
      }

      workspace.labels = workspace.labels.filter((entry) => entry.id !== target.id);
      const timestamp = nowIso();
      for (const board of workspace.boards) {
        for (const column of board.columns ?? []) {
          for (const task of column.tasks ?? []) {
            if (!(task.labelIds ?? []).includes(target.id)) continue;
            task.labelIds = task.labelIds.filter((id) => id !== target.id);
            task.updatedAt = timestamp;
          }
        }
      }

      return text(`Deleted label "${target.name}" and removed it from ${used} card(s)`);
    }),
);

server.registerTool(
  "create_board",
  {
    title: "Create board",
    description: "Create a board. Without columns it gets To Do, In Progress and Done.",
    inputSchema: {
      name: z.string().min(1),
      columns: z.array(z.string().min(1)).optional(),
    },
  },
  async ({ name, columns }) =>
    mutate((workspace) => {
      const trimmed = name.trim();
      if (workspace.boards.some((board) => board.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new ToolError(`A board named "${trimmed}" already exists.`);
      }

      const columnNames = columns?.length ? columns : ["To Do", "In Progress", "Done"];
      const board = {
        id: randomUUID(),
        name: trimmed,
        createdAt: nowIso(),
        archivedAt: null,
        columns: columnNames.map((columnName) => ({
          id: randomUUID(),
          name: columnName,
          tasks: [],
        })),
      };
      workspace.boards.push(board);
      return text(
        `Created board "${board.name}" with columns ${columnNames.join(", ")} (id ${board.id})`,
      );
    }),
);

server.registerTool(
  "rename_board",
  {
    title: "Rename board",
    description: "Rename a board. Its columns and cards are untouched.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      name: z.string().min(1),
    },
  },
  async ({ board, name }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new ToolError("A board needs a name.");
      requireFreeBoardName(workspace, trimmed, target.id);

      const previous = target.name;
      target.name = trimmed;
      return text(`Renamed board "${previous}" to "${trimmed}"`);
    }),
);

server.registerTool(
  "archive_board",
  {
    title: "Archive board",
    description:
      "Archive a board, or restore an archived one. Nothing is deleted: an archived board leaves the app's Boards list and its cards stop counting toward filters and smart lists.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      archived: z.boolean().optional().describe("false restores the board (default true)"),
    },
  },
  async ({ board, archived = true }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const isArchived = target.archivedAt != null;
      if (isArchived === archived) {
        return text(`Board "${target.name}" is already ${archived ? "archived" : "active"}.`);
      }
      target.archivedAt = archived ? nowIso() : null;
      return text(`${archived ? "Archived" : "Restored"} board "${target.name}"`);
    }),
);

server.registerTool(
  "delete_board",
  {
    title: "Delete board",
    description:
      "Permanently delete a board with every card on it, archived cards included, plus their attachment files. This cannot be undone.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      confirm: z.boolean().optional().describe("Required when the board still holds cards"),
    },
  },
  async ({ board, confirm }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const tasks = boardTasks(target);
      if (tasks.length > 0 && confirm !== true) {
        throw new ToolError(
          `"${target.name}" holds ${tasks.length} card(s), which would be deleted for good. Call again with confirm: true.`,
        );
      }

      for (const task of tasks) clearCardAttachments(task.id);
      workspace.boards = workspace.boards.filter((entry) => entry.id !== target.id);
      return text(`Deleted board "${target.name}" and ${tasks.length} card(s)`);
    }),
);

server.registerTool(
  "add_column",
  {
    title: "Add column",
    description: "Add an empty column to a board.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      name: z.string().min(1),
      position: z.enum(["first", "last"]).optional().describe("Defaults to last"),
    },
  },
  async ({ board, name, position }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new ToolError("A column needs a name.");
      requireFreeColumnName(target, trimmed);

      const columns = (target.columns ??= []);
      const column = { id: randomUUID(), name: trimmed, tasks: [] };
      if (position === "first") columns.unshift(column);
      else columns.push(column);

      return text(`Added column "${column.name}" to "${target.name}" (id ${column.id})`);
    }),
);

server.registerTool(
  "rename_column",
  {
    title: "Rename column",
    description: "Rename a column on a board. Its cards stay where they are.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      column: z.string().describe("Column name or id"),
      name: z.string().min(1),
    },
  },
  async ({ board, column, name }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const current = requireColumn(target, column);
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new ToolError("A column needs a name.");
      requireFreeColumnName(target, trimmed, current.id);

      const previous = current.name;
      current.name = trimmed;
      return text(`Renamed column "${previous}" to "${trimmed}" on "${target.name}"`);
    }),
);

server.registerTool(
  "move_column",
  {
    title: "Move column",
    description: "Reorder a column on its board by moving it to a 1-based position.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      column: z.string().describe("Column name or id"),
      to_index: z.number().int().positive().describe("1-based target position, left to right"),
    },
  },
  async ({ board, column, to_index }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const current = requireColumn(target, column);
      const columns = (target.columns ??= []);
      const from = columns.indexOf(current);
      const to = Math.min(to_index, columns.length) - 1;

      if (to === from) {
        return text(`Column "${current.name}" is already at position ${from + 1}`);
      }

      columns.splice(from, 1);
      columns.splice(to, 0, current);
      return text(
        `Moved column "${current.name}" to position ${to + 1} of ${columns.length} on "${target.name}"`,
      );
    }),
);

server.registerTool(
  "delete_column",
  {
    title: "Delete column",
    description:
      "Permanently delete a column with every card in it, archived cards included, plus their attachment files. Move the cards out first to keep them.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      column: z.string().describe("Column name or id"),
      confirm: z.boolean().optional().describe("Required when the column still holds cards"),
    },
  },
  async ({ board, column, confirm }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const current = requireColumn(target, column);
      const tasks = current.tasks ?? [];
      if (tasks.length > 0 && confirm !== true) {
        throw new ToolError(
          `"${current.name}" holds ${tasks.length} card(s), which would be deleted for good. Move them with move_card, or call again with confirm: true.`,
        );
      }

      for (const task of tasks) clearCardAttachments(task.id);
      target.columns = (target.columns ?? []).filter((entry) => entry.id !== current.id);
      return text(
        `Deleted column "${current.name}" and ${tasks.length} card(s) from "${target.name}"`,
      );
    }),
);

server.registerTool(
  "archive_column_cards",
  {
    title: "Archive a column's cards",
    description:
      "Archive every active card in a column at once. Archived cards are hidden from the board but stay recoverable.",
    inputSchema: {
      board: z.string().describe("Board name or id"),
      column: z.string().describe("Column name or id"),
    },
  },
  async ({ board, column }) =>
    mutate((workspace) => {
      const target = requireBoard(workspace, board);
      const current = requireColumn(target, column);

      const timestamp = nowIso();
      let archived = 0;
      for (const task of current.tasks ?? []) {
        if (task.archivedAt != null) continue;
        task.archivedAt = timestamp;
        task.updatedAt = timestamp;
        archived += 1;
      }

      if (archived === 0) {
        return text(`No active cards in ${target.name} / ${current.name}`);
      }
      return text(`Archived ${archived} card(s) in ${target.name} / ${current.name}`);
    }),
);

server.registerTool(
  "add_card",
  {
    title: "Add card",
    description:
      "Add a card to a board column, or a subtask of an existing card with parent_id. A subtask may go in any column of the parent's board; without `column` it joins the parent. Labels must already exist; create them with create_label first.",
    inputSchema: {
      board: z.string().optional().describe("Board name or id; not needed with parent_id"),
      column: z.string().optional().describe("Defaults to the board's first column"),
      parent_id: z
        .string()
        .optional()
        .describe("Add this as a subtask of that card, in the parent's column"),
      title: z.string().min(1),
      description: z.string().optional().describe("Markdown"),
      priority: z.enum(PRIORITIES).optional(),
      due_date: z.string().regex(DATE_ONLY).optional().describe("yyyy-MM-dd"),
      labels: z.array(z.string()).optional().describe("Label names or ids"),
      position: z.enum(["top", "bottom"]).optional().describe("Ignored for subtasks"),
    },
  },
  async ({ board, column, parent_id, title, description, priority, due_date, labels, position }) =>
    mutate((workspace) => {
      let parent;
      let targetBoard;
      let targetColumn;

      if (parent_id !== undefined) {
        parent = locateCard(workspace, parent_id);
        if (parent.task.parentId != null) {
          throw new ToolError(
            `"${parent.task.title}" is itself a subtask, and nesting is only one level deep.`,
          );
        }
        targetBoard = parent.board;
        targetColumn = column === undefined ? parent.column : requireColumn(parent.board, column);
      } else {
        if (board === undefined) {
          throw new ToolError("Pass a board, or a parent_id to add a subtask to a card.");
        }
        targetBoard = requireBoard(workspace, board);
        const columns = targetBoard.columns ?? [];
        if (columns.length === 0) {
          throw new ToolError(`Board "${targetBoard.name}" has no columns yet.`);
        }
        targetColumn = column === undefined ? columns[0] : requireColumn(targetBoard, column);
      }

      const labelIds = resolveLabelIds(workspace, labels ?? []);
      const timestamp = nowIso();
      const task = {
        id: randomUUID(),
        parentId: parent === undefined ? null : parent.task.id,
        title: title.trim(),
        description: description ?? "",
        priority: priority ?? "none",
        dueDate: due_date ?? null,
        labelIds,
        completed: false,
        completedAt: null,
        archivedAt: null,
        comments: [],
        attachments: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      if (parent !== undefined) {
        targetColumn.tasks ??= [];
        targetColumn.tasks.splice(subtaskInsertIndex(targetColumn.tasks, parent.task.id), 0, task);
        syncParentColumn(targetBoard, parent.task.id);
        return text(
          `Added subtask "${task.title}" under "${parent.task.title}" in ${targetBoard.name} / ${targetColumn.name} (id ${task.id})`,
        );
      }

      insert(targetColumn, task, position);
      return text(
        `Added "${task.title}" to ${targetBoard.name} / ${targetColumn.name} (id ${task.id})`,
      );
    }),
);

server.registerTool(
  "update_card",
  {
    title: "Update card",
    description:
      "Change a card's fields. Only the fields you pass change. `labels` replaces the card's labels; `due_date: null` clears the date.",
    inputSchema: {
      card_id: z.string(),
      title: z.string().min(1).optional(),
      description: z.string().optional().describe("Markdown"),
      priority: z.enum(PRIORITIES).optional(),
      due_date: z.string().regex(DATE_ONLY).nullable().optional().describe("yyyy-MM-dd, or null"),
      completed: z.boolean().optional(),
      archived: z.boolean().optional().describe("Archived cards are hidden but recoverable"),
      labels: z.array(z.string()).optional().describe("Replaces labels; names or ids"),
    },
  },
  async ({ card_id, title, description, priority, due_date, completed, archived, labels }) =>
    mutate((workspace) => {
      const { column, task } = locateCard(workspace, card_id);
      const changed = [];

      if (title !== undefined) {
        task.title = title.trim();
        changed.push("title");
      }
      if (description !== undefined) {
        task.description = description;
        changed.push("description");
      }
      if (priority !== undefined) {
        task.priority = priority;
        changed.push("priority");
      }
      if (due_date !== undefined) {
        task.dueDate = due_date;
        changed.push("due date");
      }
      if (completed !== undefined) {
        task.completed = completed;
        // Stamp when it was ticked. `updatedAt` moves on every edit, so it can
        // never answer "what did I finish on Tuesday?"; this can. Cleared on
        // un-completion so a stale timestamp can't outlive the completion.
        task.completedAt = completed ? nowIso() : null;
        changed.push(completed ? "marked done" : "marked not done");
      }
      if (archived !== undefined) {
        // Subtasks follow their parent, so none is left visible without one.
        const timestamp = nowIso();
        task.archivedAt = archived ? (task.archivedAt ?? timestamp) : null;
        for (const subtask of childrenOf(column, task.id)) {
          subtask.archivedAt = archived ? (subtask.archivedAt ?? timestamp) : null;
          subtask.updatedAt = timestamp;
        }
        changed.push(archived ? "archived" : "restored");
      }
      if (labels !== undefined) {
        task.labelIds = resolveLabelIds(workspace, labels);
        changed.push("labels");
      }

      if (changed.length === 0) {
        throw new ToolError("Nothing to update — pass at least one field to change.");
      }

      task.updatedAt = nowIso();
      return text(`Updated "${task.title}": ${changed.join(", ")}`);
    }),
);

server.registerTool(
  "move_card",
  {
    title: "Move card",
    description:
      "Move a card to another column, optionally on a different board. A card takes the subtasks in its own column with it. A subtask keeps its link and its parent follows it, unless it moves to another board, which promotes it.",
    inputSchema: {
      card_id: z.string(),
      column: z.string().describe("Destination column name or id"),
      board: z.string().optional().describe("Destination board; defaults to the card's board"),
      position: z.enum(["top", "bottom"]).optional(),
    },
  },
  async ({ card_id, column, board, position }) =>
    mutate((workspace) => {
      const found = locateCard(workspace, card_id);
      const destinationBoard = board === undefined ? found.board : requireBoard(workspace, board);
      const destinationColumn = requireColumn(destinationBoard, column);
      const wasSubtask = found.task.parentId != null;

      if (destinationColumn === found.column && position === undefined && !wasSubtask) {
        return text(
          `"${found.task.title}" is already in ${destinationBoard.name} / ${destinationColumn.name}`,
        );
      }

      // A subtask can only stay linked while it is on its parent's board.
      const leavesBoard = destinationBoard !== found.board;
      const parentId = found.task.parentId;

      const group = [found.task, ...childrenOf(found.column, found.task.id)];
      const moving = new Set(group.map((task) => task.id));
      found.column.tasks = (found.column.tasks ?? []).filter((task) => !moving.has(task.id));

      if (!wasSubtask || leavesBoard) found.task.parentId = null;
      found.task.updatedAt = nowIso();

      destinationColumn.tasks ??= [];
      if (position === "top") destinationColumn.tasks.unshift(...group);
      else destinationColumn.tasks.push(...group);

      if (wasSubtask && !leavesBoard) syncParentColumn(destinationBoard, parentId);

      const carried =
        group.length > 1 ? ` with ${group.length - 1} subtask${group.length === 2 ? "" : "s"}` : "";
      const promoted = wasSubtask && leavesBoard ? ", promoted to a top-level card" : "";
      return text(
        `Moved "${found.task.title}" to ${destinationBoard.name} / ${destinationColumn.name}${carried}${promoted}`,
      );
    }),
);

server.registerTool(
  "make_subtask",
  {
    title: "Make subtask",
    description:
      "Turn a card into a subtask of another card. It keeps its own column, its description, labels, comments and attachments; the parent then moves to follow its subtasks. Nesting is one level deep.",
    inputSchema: {
      card_id: z.string(),
      parent_id: z.string().describe("The card that should own it"),
    },
  },
  async ({ card_id, parent_id }) =>
    mutate((workspace) => {
      const found = locateCard(workspace, card_id);
      const parent = locateCard(workspace, parent_id);

      if (found.task.id === parent.task.id) {
        throw new ToolError("A card cannot be its own subtask.");
      }
      if (parent.task.parentId != null) {
        throw new ToolError(
          `"${parent.task.title}" is itself a subtask, and nesting is only one level deep.`,
        );
      }
      if (childrenOfBoard(found.board, found.task.id).length > 0) {
        throw new ToolError(
          `"${found.task.title}" has subtasks of its own, so it cannot become one. Promote or move those first.`,
        );
      }
      if (found.board !== parent.board) {
        throw new ToolError(
          `"${found.task.title}" and "${parent.task.title}" are on different boards; move one across first.`,
        );
      }
      if (found.task.parentId === parent.task.id) {
        return text(`"${found.task.title}" is already a subtask of "${parent.task.title}"`);
      }

      // The card stays where it is; the parent is the one that moves.
      const kept = (found.column.tasks ?? []).filter((task) => task.id !== found.task.id);
      found.task.parentId = parent.task.id;
      found.task.updatedAt = nowIso();
      kept.splice(subtaskInsertIndex(kept, parent.task.id), 0, found.task);
      found.column.tasks = kept;

      syncParentColumn(found.board, parent.task.id);

      return text(
        `"${found.task.title}" is now a subtask of "${parent.task.title}", staying in ${found.board.name} / ${found.column.name}`,
      );
    }),
);

server.registerTool(
  "promote_card",
  {
    title: "Promote subtask",
    description:
      "Turn a subtask back into a top-level card, placed just after its former parent's group.",
    inputSchema: { card_id: z.string() },
  },
  async ({ card_id }) =>
    mutate((workspace) => {
      const found = locateCard(workspace, card_id);
      if (found.task.parentId == null) {
        return text(`"${found.task.title}" is already a top-level card`);
      }

      const parentId = found.task.parentId;
      const remaining = (found.column.tasks ?? []).filter((task) => task.id !== found.task.id);
      found.task.parentId = null;
      found.task.updatedAt = nowIso();
      remaining.splice(subtaskInsertIndex(remaining, parentId), 0, found.task);
      found.column.tasks = remaining;

      syncParentColumn(found.board, parentId);

      return text(
        `Promoted "${found.task.title}" to a top-level card in ${found.board.name} / ${found.column.name}`,
      );
    }),
);

server.registerTool(
  "add_comment",
  {
    title: "Add comment",
    description: "Append a Markdown comment to a card.",
    inputSchema: {
      card_id: z.string(),
      body: z.string().min(1).describe("Markdown"),
    },
  },
  async ({ card_id, body }) =>
    mutate((workspace) => {
      const { task } = locateCard(workspace, card_id);
      const trimmed = body.trim();
      if (trimmed.length === 0) throw new ToolError("A comment needs a body.");

      task.comments ??= [];
      task.comments.push({ id: randomUUID(), body: trimmed, createdAt: nowIso(), editedAt: null });
      task.updatedAt = nowIso();

      return text(`Added a comment to "${task.title}"`);
    }),
);

server.registerTool(
  "attach_file",
  {
    title: "Attach files",
    description:
      "Attach files to a card. Each one is copied into TaskFlow's own attachment library, so the card keeps working if the original moves.",
    inputSchema: {
      card_id: z.string(),
      paths: z
        .array(z.string().min(1))
        .min(1)
        .describe("Absolute file paths (~ is expanded); folders cannot be attached"),
    },
  },
  async ({ card_id, paths }) =>
    mutate((workspace) => {
      const { task } = locateCard(workspace, card_id);

      // Check every source before copying anything, so a bad path in the middle of
      // the list cannot leave half-copied files behind an unwritten card.
      const sources = paths.map((source) => {
        const resolved = expandHome(source.trim());
        if (!path.isAbsolute(resolved)) {
          throw new ToolError(`"${source}" is not an absolute path.`);
        }

        let stats;
        try {
          stats = fs.statSync(resolved);
        } catch {
          throw new ToolError(`No file at "${resolved}".`);
        }
        if (stats.isDirectory()) {
          throw new ToolError(`"${resolved}" is a folder — only files can be attached.`);
        }
        if (stats.size > MAX_ATTACHMENT_BYTES) {
          throw new ToolError(
            `"${path.basename(resolved)}" is ${formatMegabytes(stats.size)}, over the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} attachment limit.`,
          );
        }
        return { resolved, size: stats.size };
      });

      const directory = path.join(ATTACHMENTS_ROOT, task.id);
      fs.mkdirSync(directory, { recursive: true });
      task.attachments ??= [];

      const added = [];
      for (const { resolved, size } of sources) {
        const id = randomUUID();
        const name = sanitizeFileName(path.basename(resolved));
        const destination = path.join(directory, `${id}__${name}`);
        fs.copyFileSync(resolved, destination);
        task.attachments.push({ id, name, path: destination, size, addedAt: nowIso() });
        added.push(name);
      }

      task.updatedAt = nowIso();
      return text(`Attached ${added.join(", ")} to "${task.title}"`);
    }),
);

server.registerTool(
  "remove_attachment",
  {
    title: "Remove attachment",
    description: "Remove one attachment from a card and delete its copied file.",
    inputSchema: {
      card_id: z.string(),
      attachment: z.string().describe("Attachment id or file name (see get_card)"),
    },
  },
  async ({ card_id, attachment }) =>
    mutate((workspace) => {
      const { task } = locateCard(workspace, card_id);
      const attachments = task.attachments ?? [];
      const needle = attachment.trim().toLowerCase();
      const found =
        attachments.find((entry) => entry.id === attachment) ??
        attachments.find((entry) => entry.name.toLowerCase() === needle);

      if (!found) {
        const names = attachments.map((entry) => entry.name).join(", ") || "(none)";
        throw new ToolError(`No attachment "${attachment}" on "${task.title}". It has: ${names}`);
      }

      fs.rmSync(assertManagedPath(found.path), { force: true });
      task.attachments = attachments.filter((entry) => entry.id !== found.id);
      task.updatedAt = nowIso();

      return text(`Removed attachment "${found.name}" from "${task.title}"`);
    }),
);

await server.connect(new StdioServerTransport());
