/**
 * Handler Registration
 *
 * Register all your IPC handlers here
 */

import * as path from "path";
import { fileURLToPath } from "url";

import { appHandlers } from "./app.js";
import { attachmentHandlers } from "./attachments.js";
import { workspaceHandlers } from "./workspace.js";
import { getSettingsWindow, openSettingsWindow } from "../windows/settings-window.js";

import { ipcMain, logger } from "@glaze/core/backend";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function registerHandlers(): void {
  logger.info("handlers", "Registering IPC handlers...");

  // Register app handlers using ipcMain API
  ipcMain.handle("app:getInfo", async (_event) => {
    return await appHandlers.getInfo();
  });

  // Return the .glaze project path (used for deep links back to the host)
  // __dirname = build/main, so two levels up is the app root
  ipcMain.handle("app:getProjectPath", async () => {
    return path.join(__dirname, "..", "..");
  });

  // Settings window handlers
  ipcMain.handle("window:openSettings", async (_event) => {
    await openSettingsWindow();
  });

  ipcMain.handle("window:closeSettings", async (_event) => {
    getSettingsWindow()?.close();
  });

  // Boards, columns, tasks and comments - the whole document is loaded and saved at once.
  ipcMain.handle("workspace:load", async (_event) => {
    return await workspaceHandlers.load();
  });

  ipcMain.handle("workspace:save", async (_event, payload: unknown) => {
    return await workspaceHandlers.save(payload);
  });

  // Attachments live on disk under <userData>/attachments/<taskId>/
  ipcMain.handle("attachments:pick", async (_event, payload: unknown) => {
    return await attachmentHandlers.pick(payload);
  });

  ipcMain.handle("attachments:import", async (_event, payload: unknown) => {
    return await attachmentHandlers.import(payload);
  });

  ipcMain.handle("attachments:remove", async (_event, payload: unknown) => {
    await attachmentHandlers.remove(payload);
  });

  ipcMain.handle("attachments:clearTask", async (_event, payload: unknown) => {
    await attachmentHandlers.clearTask(payload);
  });

  ipcMain.handle("attachments:open", async (_event, payload: unknown) => {
    await attachmentHandlers.open(payload);
  });

  ipcMain.handle("attachments:reveal", async (_event, payload: unknown) => {
    await attachmentHandlers.reveal(payload);
  });

  logger.info("handlers", "IPC handlers registered");
}
