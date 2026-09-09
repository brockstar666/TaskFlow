/**
 * React Query bindings for the workspace document and attachment operations.
 *
 * Mutations are applied optimistically to the cache and then persisted; a failed
 * save surfaces a toast and refetches so the UI cannot silently drift from disk.
 */

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@glaze/core/components";

import { errorMessage, invoke } from "./ipc";
import type { Attachment, Workspace } from "./types";

export const workspaceQueryKey = ["workspace"] as const;

export function useWorkspace() {
  return useQuery({
    queryKey: workspaceQueryKey,
    queryFn: () => invoke<Workspace>("workspace:load"),
    staleTime: Infinity,
    // The MCP server can edit the same file from outside the app, so re-read on
    // focus rather than trusting the cache forever.
    refetchOnWindowFocus: "always",
  });
}

export type WorkspaceRecipe = (workspace: Workspace) => Workspace;

/** Returns a writer that takes a pure recipe, updates the cache, then saves. */
export function useWorkspaceWriter() {
  const queryClient = useQueryClient();
  const { mutate } = useMutation({
    mutationFn: (next: Workspace) => invoke<Workspace>("workspace:save", next),
    onError: (error: unknown) => {
      toast.error(`Could not save changes: ${errorMessage(error)}`);
      void queryClient.invalidateQueries({ queryKey: workspaceQueryKey });
    },
  });

  return React.useCallback(
    (recipe: WorkspaceRecipe) => {
      const current = queryClient.getQueryData<Workspace>(workspaceQueryKey);
      if (!current) return;
      const next = recipe(current);
      if (next === current) return;
      queryClient.setQueryData(workspaceQueryKey, next);
      mutate(next);
    },
    [mutate, queryClient],
  );
}

export function pickAttachments(taskId: string): Promise<Attachment[]> {
  return invoke<Attachment[]>("attachments:pick", { taskId });
}

export function importAttachments(taskId: string, paths: string[]): Promise<Attachment[]> {
  return invoke<Attachment[]>("attachments:import", { taskId, paths });
}

export function removeAttachmentFile(path: string): Promise<void> {
  return invoke<void>("attachments:remove", { path });
}

export function clearTaskAttachments(taskId: string): Promise<void> {
  return invoke<void>("attachments:clearTask", { taskId });
}

export function openAttachment(path: string): Promise<void> {
  return invoke<void>("attachments:open", { path });
}

export function revealAttachment(path: string): Promise<void> {
  return invoke<void>("attachments:reveal", { path });
}

/** Resolve native file paths for a Finder drop; non-file drops yield nothing. */
export function resolveDroppedPaths(dataTransfer: DataTransfer): string[] {
  const getPathForFile = window.glazeAPI?.webUtils?.getPathForFile;
  if (!getPathForFile) return [];
  return Array.from(dataTransfer.files)
    .map((file) => getPathForFile(file))
    .filter((filePath) => filePath.length > 0);
}
