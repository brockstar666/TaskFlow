import * as React from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Text,
} from "@glaze/core/components";

import type { Board, Task } from "../lib/types";
import { canNest } from "../lib/workspace-ops";

interface ParentPickerDialogProps {
  board: Board;
  task: Task;
  onOpenChange: (open: boolean) => void;
  onSelect: (parentId: string) => void;
}

/**
 * Pick the card a card should become a subtask of. Only top-level cards that can
 * legally take it are listed; the card keeps its own column, because a parent may
 * hold subtasks in several.
 */
export function ParentPickerDialog({
  board,
  task,
  onOpenChange,
  onSelect,
}: ParentPickerDialogProps) {
  const [query, setQuery] = React.useState("");

  const candidates = board.columns.flatMap((column) =>
    column.tasks
      .filter(
        (candidate) => candidate.archivedAt === null && canNest(board, task.id, candidate.id),
      )
      .map((candidate) => ({ column, task: candidate })),
  );

  const needle = query.trim().toLowerCase();
  const matches =
    needle.length === 0
      ? candidates
      : candidates.filter((candidate) => candidate.task.title.toLowerCase().includes(needle));

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onOpenChange(false);
      }}
    >
      <DialogContent size="large" showCloseButton>
        <DialogHeader>
          <DialogTitle variant="regular">Make Subtask Of…</DialogTitle>
          <DialogDescription>
            “{task.title}” stays in its column and keeps its comments, labels and attachments.
            The card you pick moves to follow its subtasks.
          </DialogDescription>
        </DialogHeader>

        <DialogBody maxHeight="52vh" className="flex flex-col gap-2">
          <Input
            autoFocus
            aria-label="Search cards"
            placeholder="Search cards"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />

          {matches.length === 0 ? (
            <EmptyState
              title={candidates.length === 0 ? "No card can take this one" : "No matches"}
              description={
                candidates.length === 0
                  ? "Subtasks are one level deep, so a card that already has subtasks of its own cannot be nested."
                  : "No card on this board matches that search."
              }
            />
          ) : (
            <div className="flex flex-col gap-1">
              {matches.map((candidate) => (
                <Button
                  key={candidate.task.id}
                  variant="transparent"
                  className="h-auto min-w-0 justify-start py-1.5"
                  onClick={() => onSelect(candidate.task.id)}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <Text truncate className="min-w-0">
                      {candidate.task.title}
                    </Text>
                    <Text variant="small" color="tertiary">
                      {candidate.column.name}
                    </Text>
                  </span>
                </Button>
              ))}
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
