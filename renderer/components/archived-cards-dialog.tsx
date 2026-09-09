import * as React from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import {
  AlertDialog,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Text,
} from "@glaze/core/components";

import { formatTimestamp } from "../lib/format";
import type { Board, Task } from "../lib/types";
import { clearTaskAttachments, useWorkspaceWriter } from "../lib/workspace-hooks";
import {
  collectArchivedTasks,
  collectGroupIds,
  removeTask,
  restoreTask,
} from "../lib/workspace-ops";

interface ArchivedCardsDialogProps {
  boardId: string;
  board: Board;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Cards archived from any column on this board, with restore or permanent delete. */
export function ArchivedCardsDialog({
  boardId,
  board,
  open,
  onOpenChange,
}: ArchivedCardsDialogProps) {
  const write = useWorkspaceWriter();
  const [pendingDelete, setPendingDelete] = React.useState<Task | null>(null);
  const archived = collectArchivedTasks(board);

  async function deleteForever(task: Task) {
    await Promise.all(
      collectGroupIds(board, task.id).map((id) => clearTaskAttachments(id).catch(() => undefined)),
    );
    write((workspace) => removeTask(workspace, boardId, task.id));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="large" showCloseButton>
        <DialogHeader>
          <DialogTitle variant="regular">Archived Cards</DialogTitle>
        </DialogHeader>

        <DialogBody maxHeight="60vh" className="flex flex-col gap-1.5">
          {archived.length === 0 ? (
            <EmptyState
              title="No archived cards"
              description="Cards you archive stay here until you restore or delete them for good."
            />
          ) : (
            archived.map(({ column, task, parent }) => (
              <div
                key={task.id}
                className="flex items-center gap-2 rounded-card bg-control-subtle px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <Text truncate>{task.title}</Text>
                  <Text variant="small" color="tertiary">
                    {parent ? `Subtask of “${parent.title}”` : `From ${column.name}`} · archived{" "}
                    {formatTimestamp(task.archivedAt ?? task.updatedAt)}
                  </Text>
                </div>
                <Button
                  size="small"
                  variant="transparent"
                  onClick={() => write((workspace) => restoreTask(workspace, boardId, task.id))}
                >
                  <RotateCcw />
                  Restore
                </Button>
                <Button
                  iconOnly
                  size="small"
                  variant="transparent"
                  aria-label={`Delete "${task.title}" forever`}
                  onClick={() => setPendingDelete(task)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))
          )}
        </DialogBody>
      </DialogContent>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete "${pendingDelete.title}" forever?` : "Delete card forever?"}
        description="This permanently deletes the card, its subtasks, comments and attached files. This cannot be undone."
        confirmLabel="Delete Forever"
        confirmVariant="destructive"
        onConfirm={async () => {
          if (pendingDelete) await deleteForever(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </Dialog>
  );
}
