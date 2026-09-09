/**
 * Workspace IPC handlers - thin wrappers over the store.
 */

import { workspaceStore } from "../services/workspace-store.js";
import { type Workspace } from "../services/workspace-types.js";

export const workspaceHandlers = {
  load(): Promise<Workspace> {
    return workspaceStore.load();
  },

  /** The payload is untrusted; the store normalizes it before persisting. */
  save(payload: unknown): Promise<Workspace> {
    return workspaceStore.save(payload as Workspace);
  },
};
