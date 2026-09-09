import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Text,
} from "@glaze/core/components";

import { LABEL_COLOR_NAMES, LABEL_COLORS, LABEL_MENU_COLOR } from "../lib/labels";
import type { Label, LabelColor, Workspace } from "../lib/types";
import { useWorkspaceWriter } from "../lib/workspace-hooks";
import {
  addLabel,
  countTasksWithLabel,
  createLabel,
  nextLabelColor,
  removeLabel,
  updateLabel,
} from "../lib/workspace-ops";

interface LabelRowProps {
  label: Label;
  usageCount: number;
  onRename: (name: string) => void;
  onRecolor: (color: LabelColor) => void;
  onDelete: () => void;
}

function LabelRow({ label, usageCount, onRename, onRecolor, onDelete }: LabelRowProps) {
  const [draft, setDraft] = React.useState(label.name);

  // Keep the field in step when the name changes underneath us (e.g. another window).
  React.useEffect(() => {
    setDraft(label.name);
  }, [label.name]);

  function commit() {
    const next = draft.trim();
    if (next.length === 0) {
      setDraft(label.name);
      return;
    }
    if (next === label.name) return;
    onRename(next);
  }

  return (
    <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="transparent" size="small" aria-label={`${label.name} color`}>
            <Badge color={label.color}>{label.name}</Badge>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {LABEL_COLORS.map((color) => (
            <DropdownMenuCheckboxItem
              key={color}
              icon="circle.fill"
              iconColor={LABEL_MENU_COLOR[color]}
              checked={color === label.color}
              onCheckedChange={() => onRecolor(color)}
            >
              {LABEL_COLOR_NAMES[color]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Input
        size="small"
        variant="filled"
        aria-label={`Rename ${label.name}`}
        className="min-w-0 flex-1"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />

      <Text variant="small" color="tertiary" className="shrink-0 tabular-nums">
        {usageCount === 1 ? "1 card" : `${usageCount} cards`}
      </Text>

      <Button
        iconOnly
        size="small"
        variant="transparent"
        aria-label={`Delete label ${label.name}`}
        onClick={onDelete}
      >
        <Trash2 />
      </Button>
    </div>
  );
}

interface ManageLabelsDialogProps {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The shared label palette: create, rename, recolor and delete. */
export function ManageLabelsDialog({ workspace, open, onOpenChange }: ManageLabelsDialogProps) {
  const write = useWorkspaceWriter();
  const [pendingDelete, setPendingDelete] = React.useState<Label | null>(null);

  const pendingDeleteUsage = pendingDelete
    ? countTasksWithLabel(workspace, pendingDelete.id)
    : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="large" showCloseButton>
        <DialogHeader>
          <DialogTitle variant="regular">Labels</DialogTitle>
          <DialogDescription>Labels are shared by every card on every board.</DialogDescription>
        </DialogHeader>

        <DialogBody maxHeight="60vh" className="flex flex-col gap-1.5">
          {workspace.labels.length === 0 ? (
            <EmptyState
              title="No labels yet"
              description="Add a label to tag cards across your boards."
            />
          ) : (
            workspace.labels.map((label) => (
              <LabelRow
                key={label.id}
                label={label}
                usageCount={countTasksWithLabel(workspace, label.id)}
                onRename={(name) =>
                  write((current) =>
                    updateLabel(current, label.id, (existing) => ({ ...existing, name })),
                  )
                }
                onRecolor={(color) =>
                  write((current) =>
                    updateLabel(current, label.id, (existing) => ({ ...existing, color })),
                  )
                }
                onDelete={() => setPendingDelete(label)}
              />
            ))
          )}

          <Button
            variant="transparent"
            size="small"
            className="mt-1 w-full justify-start"
            onClick={() =>
              write((current) =>
                addLabel(current, createLabel("New label", nextLabelColor(current.labels))),
              )
            }
          >
            <Plus />
            Add label
          </Button>
        </DialogBody>
      </DialogContent>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete the “${pendingDelete.name}” label?` : "Delete label?"}
        description={
          pendingDeleteUsage > 0
            ? `It will be removed from ${pendingDeleteUsage} card${pendingDeleteUsage === 1 ? "" : "s"} across your boards. The cards themselves are kept.`
            : "The label will be removed from your workspace."
        }
        confirmLabel="Delete Label"
        confirmVariant="destructive"
        onConfirm={() => {
          if (pendingDelete) {
            write((current) => removeLabel(current, pendingDelete.id));
          }
          setPendingDelete(null);
        }}
      />
    </Dialog>
  );
}
