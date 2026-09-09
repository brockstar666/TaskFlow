/**
 * Attachment IPC handlers. Every payload is validated at this boundary.
 */

import { attachmentService } from "../services/attachment-service.js";
import type { Attachment } from "../services/workspace-types.js";

function asRecord(payload: unknown): Record<string, unknown> {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("Expected an object payload");
  }
  return payload as Record<string, unknown>;
}

function requireTaskId(payload: unknown): string {
  const taskId = asRecord(payload).taskId;
  if (typeof taskId !== "string" || taskId.trim().length === 0) {
    throw new Error("`taskId` must be a non-empty string");
  }
  return taskId;
}

function requirePath(payload: unknown): string {
  const filePath = asRecord(payload).path;
  if (typeof filePath !== "string" || filePath.trim().length === 0) {
    throw new Error("`path` must be a non-empty string");
  }
  return filePath;
}

function requirePaths(payload: unknown): string[] {
  const paths = asRecord(payload).paths;
  if (!Array.isArray(paths)) {
    throw new Error("`paths` must be an array of file paths");
  }
  const valid = paths.filter(
    (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
  );
  if (valid.length === 0) {
    throw new Error("No readable file paths were provided");
  }
  return valid;
}

export const attachmentHandlers = {
  pick(payload: unknown): Promise<Attachment[]> {
    return attachmentService.pick(requireTaskId(payload));
  },

  import(payload: unknown): Promise<Attachment[]> {
    return attachmentService.importPaths(requireTaskId(payload), requirePaths(payload));
  },

  remove(payload: unknown): Promise<void> {
    return attachmentService.remove(requirePath(payload));
  },

  clearTask(payload: unknown): Promise<void> {
    return attachmentService.clearTask(requireTaskId(payload));
  },

  open(payload: unknown): Promise<void> {
    return attachmentService.open(requirePath(payload));
  },

  reveal(payload: unknown): Promise<void> {
    return attachmentService.reveal(requirePath(payload));
  },
};
