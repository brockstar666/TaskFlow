/**
 * Which parent cards have their subtasks folded away.
 *
 * This is view state rather than part of the workspace document, so it lives in
 * localStorage (the MCP server never sees it) and every column reads the same set
 * through `useSyncExternalStore`. Keyed by parent id, so a parent collapsed in one
 * column is collapsed wherever its subtasks sit, ghost groups included.
 */

import * as React from "react";

const STORAGE_KEY = "taskflow.collapsedParents";

const listeners = new Set<() => void>();
let collapsed: ReadonlySet<string> = load();

function load(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

function commit(next: ReadonlySet<string>) {
  collapsed = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Storage full or unavailable: keep the state for this session only.
  }
  for (const listener of listeners) listener();
}

export function setCollapsed(parentIds: Iterable<string>, value: boolean) {
  const next = new Set(collapsed);
  let changed = false;
  for (const id of parentIds) {
    if (next.has(id) === value) continue;
    if (value) next.add(id);
    else next.delete(id);
    changed = true;
  }
  if (changed) commit(next);
}

export function toggleCollapsed(parentId: string) {
  setCollapsed([parentId], !collapsed.has(parentId));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot() {
  return collapsed;
}

export function useCollapsedParents(): ReadonlySet<string> {
  return React.useSyncExternalStore(subscribe, snapshot);
}
