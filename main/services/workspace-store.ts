/**
 * Durable workspace persistence.
 *
 * The whole board document is small for personal use, so every mutation saves the
 * full document atomically through a temp file. Writes are serialized on a queue so
 * overlapping saves cannot interleave.
 *
 * The document is cached in memory, but the MCP server in `mcp/` writes the same file
 * from its own process, so the cache is only trusted while the file's mtime matches
 * what we last read.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { createStarterWorkspace, normalizeWorkspace, type Workspace } from "./workspace-types.js";

import { app, logger } from "@glaze/core/backend";

function isFileNotFound(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

class WorkspaceStore {
  private cache: Workspace | null = null;
  private cacheMtimeMs: number | null = null;
  private filePath: string | null = null;
  private saveQueue: Promise<void> = Promise.resolve();

  private async getFilePath(): Promise<string> {
    if (!this.filePath) {
      const userDataPath = app.getPath("userData");
      await fs.mkdir(userDataPath, { recursive: true });
      this.filePath = path.join(userDataPath, "workspace.json");
    }
    return this.filePath;
  }

  /** `null` when the file is missing. */
  private async readMtimeMs(filePath: string): Promise<number | null> {
    try {
      return (await fs.stat(filePath)).mtimeMs;
    } catch (error) {
      if (isFileNotFound(error)) return null;
      throw error;
    }
  }

  async load(): Promise<Workspace> {
    const filePath = await this.getFilePath();

    if (this.cache && (await this.readMtimeMs(filePath)) === this.cacheMtimeMs) {
      return this.cache;
    }

    try {
      const raw = await fs.readFile(filePath, "utf-8");
      const parsed: unknown = JSON.parse(raw);
      this.cache = normalizeWorkspace(parsed);
      this.cacheMtimeMs = await this.readMtimeMs(filePath);
      return this.cache;
    } catch (error) {
      if (!isFileNotFound(error)) {
        logger.error(
          "workspace-store",
          `Failed to read ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
        );
        throw error;
      }
    }

    logger.info("workspace-store", "No workspace.json yet - seeding starter board");
    return await this.save(createStarterWorkspace());
  }

  async save(next: Workspace): Promise<Workspace> {
    const normalized = normalizeWorkspace(next);
    this.cache = normalized;

    const write = this.saveQueue
      .catch(() => undefined)
      .then(async () => {
        const filePath = await this.getFilePath();
        const tempPath = `${filePath}.${process.pid}.tmp`;
        try {
          await fs.writeFile(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf-8");
          await fs.rename(tempPath, filePath);
          this.cacheMtimeMs = await this.readMtimeMs(filePath);
        } finally {
          await fs.rm(tempPath, { force: true });
        }
      });

    this.saveQueue = write;
    await write;
    return normalized;
  }
}

export const workspaceStore = new WorkspaceStore();
