/**
 * Attachment file management.
 *
 * Files chosen in a dialog or dropped from Finder are copied into
 * `<userData>/attachments/<taskId>/` so the card keeps working after the original
 * is moved or deleted. Only paths inside that root may be opened, revealed, or
 * removed through IPC.
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import type { Attachment } from "./workspace-types.js";

import { app, dialog, logger, shell } from "@glaze/core/backend";

const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;

const UNSAFE_NAME_CHARS = new Set(["/", "\\", ":"]);

function sanitizeFileName(name: string): string {
  const cleaned = Array.from(name)
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || UNSAFE_NAME_CHARS.has(character) ? "-" : character;
    })
    .join("")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "attachment";
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function attachmentsRoot(): string {
  return path.join(app.getPath("userData"), "attachments");
}

async function ensureTaskDirectory(taskId: string): Promise<string> {
  const directory = path.join(attachmentsRoot(), taskId);
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

/** Reject any path the renderer supplies that is not inside our attachments root. */
function assertManagedPath(candidate: string): string {
  const root = attachmentsRoot();
  const resolved = path.resolve(candidate);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Refusing to touch a file outside the TaskFlow attachments folder");
  }
  return resolved;
}

async function importPaths(taskId: string, sourcePaths: string[]): Promise<Attachment[]> {
  const directory = await ensureTaskDirectory(taskId);
  const created: Attachment[] = [];

  for (const sourcePath of sourcePaths) {
    const stats = await fs.stat(sourcePath);
    if (stats.isDirectory()) {
      logger.warn("attachments", `Skipping folder "${sourcePath}" - only files can be attached`);
      continue;
    }
    if (stats.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `"${path.basename(sourcePath)}" is ${formatMegabytes(stats.size)}, which exceeds the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} attachment limit`,
      );
    }

    const id = randomUUID();
    const name = sanitizeFileName(path.basename(sourcePath));
    const destination = path.join(directory, `${id}__${name}`);
    await fs.copyFile(sourcePath, destination);

    created.push({
      id,
      name,
      path: destination,
      size: stats.size,
      addedAt: new Date().toISOString(),
    });
  }

  return created;
}

export const attachmentService = {
  importPaths,

  /** Open a native picker, then copy whatever the user chose. */
  async pick(taskId: string): Promise<Attachment[]> {
    const result = await dialog.showOpenDialog({
      title: "Add Attachments",
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled || result.filePaths.length === 0) return [];
    return await importPaths(taskId, result.filePaths);
  },

  async remove(filePath: string): Promise<void> {
    await fs.rm(assertManagedPath(filePath), { force: true });
  },

  /** Drop every attachment file for a task (used when the task or its board is deleted). */
  async clearTask(taskId: string): Promise<void> {
    const directory = assertManagedPath(path.join(attachmentsRoot(), taskId));
    await fs.rm(directory, { force: true, recursive: true });
  },

  async open(filePath: string): Promise<void> {
    const failure = await shell.openPath(assertManagedPath(filePath));
    if (failure) throw new Error(failure);
  },

  async reveal(filePath: string): Promise<void> {
    shell.showItemInFolder(assertManagedPath(filePath));
  },
};
