import * as React from "react";
import {
  Archive,
  CalendarDays,
  CornerUpLeft,
  ListTree,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldSet,
  Input,
  Markdown,
  NativeDatePickerRoot,
  NativeDatePickerTrigger,
  NativeDatePickerValue,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Text,
  Textarea,
  toast,
} from "@glaze/core/components";
import { cn } from "@glaze/core/utils";

import { hasFilePayload } from "../lib/drag";
import { formatBytes, formatDueDate, formatTimestamp } from "../lib/format";
import { errorMessage } from "../lib/ipc";
import { LABEL_MENU_COLOR } from "../lib/labels";
import type {
  Attachment,
  Board,
  BoardColumn,
  Label,
  Priority,
  Task,
  TaskComment,
} from "../lib/types";
import {
  clearTaskAttachments,
  importAttachments,
  openAttachment,
  pickAttachments,
  removeAttachmentFile,
  resolveDroppedPaths,
  revealAttachment,
  useWorkspaceWriter,
} from "../lib/workspace-hooks";
import {
  addLabel,
  addSubtask,
  archiveTask,
  collectGroupIds,
  createComment,
  createLabel,
  createTask,
  findTask,
  mapTask,
  moveTask,
  nextLabelColor,
  nowIso,
  promoteSubtask,
  removeTask,
  resolveLabels,
  setTaskCompleted,
  subtasksOfBoard,
  toggleTaskLabel,
} from "../lib/workspace-ops";

function toPriority(value: string): Priority {
  return value === "low" || value === "medium" || value === "high" ? value : "none";
}

interface TaskDetailDialogProps {
  boardId: string;
  board: Board;
  labels: Label[];
  column: BoardColumn;
  task: Task;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  onMakeSubtask: () => void;
}

export function TaskDetailDialog({
  boardId,
  board,
  labels,
  column,
  task,
  onClose,
  onOpenTask,
  onMakeSubtask,
}: TaskDetailDialogProps) {
  const write = useWorkspaceWriter();
  const [titleDraft, setTitleDraft] = React.useState(task.title);
  const [descriptionDraft, setDescriptionDraft] = React.useState(task.description);
  const [editingDescription, setEditingDescription] = React.useState(false);
  const [creatingLabel, setCreatingLabel] = React.useState(false);
  const [newLabelDraft, setNewLabelDraft] = React.useState("");
  const [commentDraft, setCommentDraft] = React.useState("");
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const [commentEditDraft, setCommentEditDraft] = React.useState("");
  const [dropActive, setDropActive] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [addingSubtask, setAddingSubtask] = React.useState(false);
  const [subtaskDraft, setSubtaskDraft] = React.useState("");

  const patchTask = React.useCallback(
    (update: (current: Task) => Task) => {
      write((workspace) => mapTask(workspace, boardId, task.id, update));
    },
    [boardId, task.id, write],
  );

  const assignedLabels = resolveLabels(labels, task.labelIds);
  // A parent can sit in any column of the board, not just this card's.
  const parent = task.parentId === null ? null : (findTask(board, task.parentId)?.task ?? null);
  const subtasks = subtasksOfBoard(board, task.id);
  /** Subtasks can sit in other columns, so each row says where it is. */
  const columnNameOf = (taskId: string): string | null => {
    const found = board.columns.find((candidate) =>
      candidate.tasks.some((current) => current.id === taskId),
    );
    return found === undefined || found.id === column.id ? null : found.name;
  };
  const doneSubtasks = subtasks.filter((subtask) => subtask.completed).length;

  function commitNewSubtask() {
    const title = subtaskDraft.trim();
    setSubtaskDraft("");
    if (title.length === 0) {
      setAddingSubtask(false);
      return;
    }
    write((workspace) =>
      addSubtask(workspace, boardId, column.id, task.id, createTask(title, task.id)),
    );
  }

  async function deleteSubtask(subtask: Task) {
    await clearTaskAttachments(subtask.id).catch(() => undefined);
    write((workspace) => removeTask(workspace, boardId, subtask.id));
  }

  function commitTitle() {
    const next = titleDraft.trim();
    if (next.length === 0) {
      setTitleDraft(task.title);
      return;
    }
    if (next === task.title) return;
    patchTask((current) => ({ ...current, title: next }));
  }

  function commitDescription() {
    if (descriptionDraft === task.description) return;
    patchTask((current) => ({ ...current, description: descriptionDraft }));
  }

  /** Add the label to the shared palette (reusing a same-named one) and to this card. */
  function commitNewLabel() {
    const name = newLabelDraft.trim();
    setNewLabelDraft("");
    setCreatingLabel(false);
    if (name.length === 0) return;

    const existing = labels.find((label) => label.name.toLowerCase() === name.toLowerCase());
    const label = existing ?? createLabel(name, nextLabelColor(labels));

    write((workspace) => {
      const withLabel = existing ? workspace : addLabel(workspace, label);
      return task.labelIds.includes(label.id)
        ? withLabel
        : toggleTaskLabel(withLabel, boardId, task.id, label.id);
    });
  }

  function toggleDescriptionEditor() {
    if (editingDescription) {
      commitDescription();
      setEditingDescription(false);
      return;
    }
    setDescriptionDraft(task.description);
    setEditingDescription(true);
  }

  async function runAttach(load: () => Promise<Attachment[]>) {
    setBusy(true);
    try {
      const created = await load();
      if (created.length === 0) return;
      patchTask((current) => ({
        ...current,
        attachments: [...current.attachments, ...created],
      }));
      toast.success(
        created.length === 1 ? `Attached "${created[0].name}"` : `Attached ${created.length} files`,
      );
    } catch (error) {
      toast.error(`Could not attach files: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  function handleFileDrop(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const paths = resolveDroppedPaths(event.dataTransfer);
    if (paths.length === 0) {
      toast.error("Those items could not be read as files from Finder.");
      return;
    }
    void runAttach(() => importAttachments(task.id, paths));
  }

  async function handleRemoveAttachment(attachment: Attachment) {
    try {
      await removeAttachmentFile(attachment.path);
    } catch (error) {
      toast.error(`Could not delete the file: ${errorMessage(error)}`);
      return;
    }
    patchTask((current) => ({
      ...current,
      attachments: current.attachments.filter((entry) => entry.id !== attachment.id),
    }));
  }

  async function handleOpenAttachment(attachment: Attachment) {
    try {
      await openAttachment(attachment.path);
    } catch (error) {
      toast.error(`Could not open "${attachment.name}": ${errorMessage(error)}`);
    }
  }

  async function handleRevealAttachment(attachment: Attachment) {
    try {
      await revealAttachment(attachment.path);
    } catch (error) {
      toast.error(`Could not reveal "${attachment.name}": ${errorMessage(error)}`);
    }
  }

  function postComment() {
    const body = commentDraft.trim();
    if (body.length === 0) return;
    patchTask((current) => ({ ...current, comments: [...current.comments, createComment(body)] }));
    setCommentDraft("");
  }

  function startEditingComment(comment: TaskComment) {
    setEditingCommentId(comment.id);
    setCommentEditDraft(comment.body);
  }

  function cancelEditingComment() {
    setEditingCommentId(null);
    setCommentEditDraft("");
  }

  function saveEditedComment() {
    const commentId = editingCommentId;
    const body = commentEditDraft.trim();
    if (commentId === null || body.length === 0) return;
    const original = task.comments.find((entry) => entry.id === commentId);
    // Saving unchanged text just closes the editor, so it never gets an "edited" mark.
    if (original && original.body !== body) {
      const editedAt = nowIso();
      patchTask((current) => ({
        ...current,
        comments: current.comments.map((entry) =>
          entry.id === commentId ? { ...entry, body, editedAt } : entry,
        ),
      }));
    }
    cancelEditingComment();
  }

  async function deleteTask() {
    await Promise.all(
      collectGroupIds(board, task.id).map((id) => clearTaskAttachments(id).catch(() => undefined)),
    );
    write((workspace) => removeTask(workspace, boardId, task.id));
    onClose();
  }

  function archiveAndClose() {
    write((workspace) => archiveTask(workspace, boardId, task.id));
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="xl"
        showCloseButton
        onEscapeKeyDown={(event) => {
          // Esc while editing a comment cancels the edit instead of closing the card.
          if (editingCommentId === null) return;
          event.preventDefault();
          cancelEditingComment();
        }}
      >
        <DialogHeader>
          {/* The visible title is the editable input below; keep an accessible name here. */}
          <DialogTitle variant="regular" className="sr-only">
            {task.title}
          </DialogTitle>
          <div className="flex items-center gap-2 pr-8">
            <Checkbox
              checked={task.completed}
              onCheckedChange={(checked) =>
                write((workspace) =>
                  setTaskCompleted(workspace, boardId, task.id, checked === true),
                )
              }
              aria-label="Mark card complete"
            />
            <Input
              size="large"
              aria-label="Card title"
              placeholder="Card title"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                event.currentTarget.blur();
              }}
            />
          </div>
          <DialogDescription>
            {parent ? `Subtask of “${parent.title}” · ` : ""}In {column.name} · added{" "}
            {formatTimestamp(task.createdAt)}
          </DialogDescription>
        </DialogHeader>

        <DialogBody maxHeight="56vh" className="flex flex-col gap-5">
          <FieldSet title="Details">
            <Field label="Column">
              <Select
                value={column.id}
                onValueChange={(columnId) => {
                  if (columnId === column.id) return;
                  write((workspace) =>
                    moveTask(workspace, boardId, task.id, columnId, Number.MAX_SAFE_INTEGER),
                  );
                }}
              >
                <SelectTrigger size="small" variant="transparent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {board.columns.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label="Parent">
              {parent ? (
                <div className="flex min-w-0 items-center gap-1">
                  <Button
                    variant="transparent"
                    size="small"
                    className="min-w-0 justify-start"
                    onClick={() => onOpenTask(parent.id)}
                  >
                    <Text variant="small-strong" truncate className="min-w-0">
                      {parent.title}
                    </Text>
                  </Button>
                  {columnNameOf(parent.id) ? (
                    <Badge color="secondary">{columnNameOf(parent.id)}</Badge>
                  ) : null}
                  <Button
                    variant="transparent"
                    size="small"
                    onClick={() =>
                      write((workspace) => promoteSubtask(workspace, boardId, task.id))
                    }
                  >
                    <CornerUpLeft />
                    Promote to Card
                  </Button>
                </div>
              ) : subtasks.length > 0 ? (
                <Text variant="small" color="tertiary">
                  Top-level card with {subtasks.length} subtask{subtasks.length === 1 ? "" : "s"}
                </Text>
              ) : (
                <Button variant="transparent" size="small" onClick={onMakeSubtask}>
                  <ListTree />
                  Make subtask of…
                </Button>
              )}
            </Field>

            <Field label="Priority">
              <Select
                value={task.priority}
                onValueChange={(value) =>
                  patchTask((current) => ({ ...current, priority: toPriority(value) }))
                }
              >
                <SelectTrigger size="small" variant="transparent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field label="Due date">
              <div className="flex items-center gap-1">
                <NativeDatePickerRoot
                  value={task.dueDate ?? ""}
                  onValueChange={(value) =>
                    patchTask((current) => ({
                      ...current,
                      dueDate: value.length > 0 ? value : null,
                    }))
                  }
                >
                  <NativeDatePickerTrigger size="small" variant="transparent">
                    <NativeDatePickerValue placeholder="No due date" />
                  </NativeDatePickerTrigger>
                </NativeDatePickerRoot>
                {task.dueDate ? (
                  <Button
                    iconOnly
                    variant="transparent"
                    size="small"
                    aria-label="Clear due date"
                    onClick={() => patchTask((current) => ({ ...current, dueDate: null }))}
                  >
                    <X />
                  </Button>
                ) : null}
              </div>
            </Field>

            <Field label="Labels">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {assignedLabels.map((label) => (
                  <Badge key={label.id} color={label.color}>
                    {label.name}
                  </Badge>
                ))}

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="transparent" size="small">
                      <Tag />
                      {assignedLabels.length === 0 ? "Add labels" : "Edit"}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {labels.map((label) => (
                      <DropdownMenuCheckboxItem
                        key={label.id}
                        icon="circle.fill"
                        iconColor={LABEL_MENU_COLOR[label.color]}
                        checked={task.labelIds.includes(label.id)}
                        onCheckedChange={() =>
                          write((workspace) =>
                            toggleTaskLabel(workspace, boardId, task.id, label.id),
                          )
                        }
                      >
                        {label.name}
                      </DropdownMenuCheckboxItem>
                    ))}
                    {labels.length > 0 ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuItem icon="plus" onSelect={() => setCreatingLabel(true)}>
                      New Label…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {creatingLabel ? (
                  <Input
                    autoFocus
                    size="small"
                    variant="filled"
                    className="w-36"
                    aria-label="New label name"
                    placeholder="Label name"
                    value={newLabelDraft}
                    onChange={(event) => setNewLabelDraft(event.target.value)}
                    onBlur={commitNewLabel}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setNewLabelDraft("");
                        setCreatingLabel(false);
                        return;
                      }
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      commitNewLabel();
                    }}
                  />
                ) : null}
              </div>
            </Field>
          </FieldSet>

          <Separator />

          <section className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Text variant="small-strong" color="secondary">
                Description
              </Text>
              <Text variant="small" color="quaternary">
                Markdown
              </Text>
              <Button
                variant="transparent"
                size="small"
                className="ml-auto"
                onClick={toggleDescriptionEditor}
              >
                {editingDescription ? "Done" : task.description.length > 0 ? "Edit" : "Add"}
              </Button>
            </div>

            {editingDescription ? (
              <Textarea
                autoFocus
                className="max-h-72"
                placeholder="Describe the task. Markdown is supported."
                value={descriptionDraft}
                onChange={(event) => setDescriptionDraft(event.target.value)}
                onBlur={commitDescription}
              />
            ) : task.description.trim().length > 0 ? (
              <div className="rounded-card bg-control-subtle px-3 py-2">
                <Markdown>{task.description}</Markdown>
              </div>
            ) : (
              <Text variant="small" color="tertiary">
                No description yet.
              </Text>
            )}
          </section>

          {/* Nesting is one level deep, so only a top-level card lists subtasks. */}
          {parent === null ? (
            <>
              <Separator />

              <section className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Text variant="small-strong" color="secondary">
                    Subtasks
                  </Text>
                  {subtasks.length > 0 ? (
                    <Text variant="small" color="quaternary" className="tabular-nums">
                      {doneSubtasks}/{subtasks.length}
                    </Text>
                  ) : null}
                  <Button
                    variant="transparent"
                    size="small"
                    className="ml-auto"
                    onClick={() => setAddingSubtask(true)}
                  >
                    <Plus />
                    Add subtask
                  </Button>
                </div>

                {subtasks.length === 0 && !addingSubtask ? (
                  <Text variant="small" color="tertiary">
                    No subtasks yet. Dropping a card onto this one also makes it a subtask.
                  </Text>
                ) : null}

                {subtasks.map((subtask) => (
                  <div
                    key={subtask.id}
                    className="flex items-center gap-2 rounded-card bg-control-subtle px-2 py-1.5"
                  >
                    <Checkbox
                      checked={subtask.completed}
                      onCheckedChange={(checked) =>
                        write((workspace) =>
                          setTaskCompleted(workspace, boardId, subtask.id, checked === true),
                        )
                      }
                      aria-label={`Mark ${subtask.title} complete`}
                    />
                    <Button
                      variant="transparent"
                      size="small"
                      className="min-w-0 flex-1 justify-start"
                      onClick={() => onOpenTask(subtask.id)}
                    >
                      <Text
                        truncate
                        color={subtask.completed ? "tertiary" : "primary"}
                        className={cn("min-w-0", subtask.completed && "line-through")}
                      >
                        {subtask.title}
                      </Text>
                    </Button>
                    {columnNameOf(subtask.id) ? (
                      <Badge color="secondary">{columnNameOf(subtask.id)}</Badge>
                    ) : null}
                    {/* A subtask carries its own due date, set without leaving the card. */}
                    <NativeDatePickerRoot
                      value={subtask.dueDate ?? ""}
                      onValueChange={(value) =>
                        write((workspace) =>
                          mapTask(workspace, boardId, subtask.id, (current) => ({
                            ...current,
                            dueDate: value.length > 0 ? value : null,
                          })),
                        )
                      }
                    >
                      <NativeDatePickerTrigger
                        size="small"
                        variant="transparent"
                        aria-label={`Due date for ${subtask.title}`}
                      >
                        <CalendarDays className="size-3.5 shrink-0" />
                        {subtask.dueDate ? (
                          <NativeDatePickerValue format={(value) => formatDueDate(value)} />
                        ) : null}
                      </NativeDatePickerTrigger>
                    </NativeDatePickerRoot>
                    {subtask.dueDate ? (
                      <Button
                        iconOnly
                        variant="transparent"
                        size="small"
                        aria-label={`Clear due date for ${subtask.title}`}
                        onClick={() =>
                          write((workspace) =>
                            mapTask(workspace, boardId, subtask.id, (current) => ({
                              ...current,
                              dueDate: null,
                            })),
                          )
                        }
                      >
                        <X />
                      </Button>
                    ) : null}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          iconOnly
                          variant="transparent"
                          size="small"
                          aria-label={`Actions for ${subtask.title}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          icon="square.and.pencil"
                          onSelect={() => onOpenTask(subtask.id)}
                        >
                          Open Subtask
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          icon="arrow.turn.up.left"
                          onSelect={() =>
                            write((workspace) => promoteSubtask(workspace, boardId, subtask.id))
                          }
                        >
                          Promote to Card
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          icon="trash"
                          color="red"
                          onSelect={() => void deleteSubtask(subtask)}
                        >
                          Delete Subtask
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}

                {addingSubtask ? (
                  <Input
                    autoFocus
                    size="small"
                    aria-label="Subtask title"
                    placeholder="What is the next step?"
                    value={subtaskDraft}
                    onChange={(event) => setSubtaskDraft(event.target.value)}
                    onBlur={commitNewSubtask}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setSubtaskDraft("");
                        setAddingSubtask(false);
                        return;
                      }
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      commitNewSubtask();
                    }}
                  />
                ) : null}
              </section>
            </>
          ) : null}

          <Separator />

          <section
            className="flex flex-col gap-2"
            onDragOver={(event) => {
              if (!hasFilePayload(event.dataTransfer)) return;
              event.preventDefault();
              event.stopPropagation();
              setDropActive(true);
            }}
            onDragLeave={(event) => {
              event.stopPropagation();
              const next = event.relatedTarget as Node | null;
              if (next && event.currentTarget.contains(next)) return;
              setDropActive(false);
            }}
            onDrop={handleFileDrop}
          >
            <div className="flex items-center gap-2">
              <Text variant="small-strong" color="secondary">
                Attachments
              </Text>
              <Text variant="small" color="quaternary" className="tabular-nums">
                {task.attachments.length}
              </Text>
              <Button
                variant="transparent"
                size="small"
                className="ml-auto"
                disabled={busy}
                onClick={() => void runAttach(() => pickAttachments(task.id))}
              >
                Add Files
              </Button>
            </div>

            <div
              className={cn(
                "flex flex-col gap-0.5 rounded-card border border-dashed p-1.5",
                dropActive ? "border-primary bg-list-selection" : "border-separator",
              )}
            >
              {task.attachments.length === 0 ? (
                <div className="flex h-14 items-center justify-center">
                  <Text variant="small" color="tertiary">
                    Drop files from Finder, or use Add Files.
                  </Text>
                </div>
              ) : (
                task.attachments.map((attachment) => (
                  <div key={attachment.id} className="flex items-center gap-1">
                    <Button
                      variant="transparent"
                      size="small"
                      className="min-w-0 flex-1 justify-start gap-2"
                      onClick={() => void handleOpenAttachment(attachment)}
                    >
                      <Paperclip />
                      <Text variant="small-strong" truncate className="min-w-0">
                        {attachment.name}
                      </Text>
                      <Text variant="small" color="tertiary" className="shrink-0 tabular-nums">
                        {formatBytes(attachment.size)}
                      </Text>
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          iconOnly
                          variant="transparent"
                          size="small"
                          aria-label={`Actions for ${attachment.name}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          icon="arrow.up.forward.app"
                          onSelect={() => void handleOpenAttachment(attachment)}
                        >
                          Open
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          icon="folder"
                          onSelect={() => void handleRevealAttachment(attachment)}
                        >
                          Show in Finder
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          icon="trash"
                          color="red"
                          onSelect={() => void handleRemoveAttachment(attachment)}
                        >
                          Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))
              )}
            </div>
          </section>

          <Separator />

          <section className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Text variant="small-strong" color="secondary">
                Comments
              </Text>
              <Text variant="small" color="quaternary" className="tabular-nums">
                {task.comments.length}
              </Text>
            </div>

            {task.comments.length === 0 ? (
              <Text variant="small" color="tertiary">
                No comments yet.
              </Text>
            ) : (
              <div className="flex flex-col gap-2">
                {task.comments.map((comment) => {
                  const editing = comment.id === editingCommentId;
                  return (
                    <div
                      key={comment.id}
                      className="group flex flex-col gap-1 rounded-card bg-control-subtle px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <Text variant="small" color="tertiary">
                          {formatTimestamp(comment.createdAt)}
                        </Text>
                        {comment.editedAt ? (
                          <Text
                            variant="small"
                            color="quaternary"
                            title={`Edited ${formatTimestamp(comment.editedAt)}`}
                          >
                            · edited
                          </Text>
                        ) : null}
                        {/* Revealed on hover, on keyboard focus, and always on touch screens;
                            hidden (but still holding the row's height) while editing. */}
                        <div
                          className={cn(
                            "ml-auto flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
                            editing && "invisible",
                          )}
                        >
                          <Button
                            iconOnly
                            variant="transparent"
                            size="small"
                            aria-label="Edit comment"
                            onClick={() => startEditingComment(comment)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            iconOnly
                            variant="transparent"
                            size="small"
                            aria-label="Delete comment"
                            onClick={() =>
                              patchTask((current) => ({
                                ...current,
                                comments: current.comments.filter(
                                  (entry) => entry.id !== comment.id,
                                ),
                              }))
                            }
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </div>
                      {editing ? (
                        <div className="flex flex-col gap-2">
                          <Textarea
                            autoFocus
                            aria-label="Edit comment"
                            className="max-h-72"
                            value={commentEditDraft}
                            onChange={(event) => setCommentEditDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (
                                event.key !== "Enter" ||
                                !(event.metaKey || event.ctrlKey) ||
                                event.nativeEvent.isComposing
                              ) {
                                return;
                              }
                              event.preventDefault();
                              event.stopPropagation();
                              saveEditedComment();
                            }}
                          />
                          <div className="flex items-center justify-end gap-2">
                            <Text variant="small" color="quaternary">
                              ⌘↩ to save · Esc to cancel
                            </Text>
                            <Button size="small" variant="muted" onClick={cancelEditingComment}>
                              Cancel
                            </Button>
                            <Button
                              size="small"
                              disabled={commentEditDraft.trim().length === 0}
                              onClick={saveEditedComment}
                            >
                              Save
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Markdown>{comment.body}</Markdown>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Textarea
                placeholder="Write a comment. Markdown is supported."
                value={commentDraft}
                onChange={(event) => setCommentDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key !== "Enter" ||
                    !(event.metaKey || event.ctrlKey) ||
                    event.nativeEvent.isComposing
                  ) {
                    return;
                  }
                  event.preventDefault();
                  postComment();
                }}
              />
              <div className="flex items-center justify-end gap-2">
                <Text variant="small" color="quaternary">
                  ⌘↩ to post
                </Text>
                <Button
                  size="small"
                  disabled={commentDraft.trim().length === 0}
                  onClick={postComment}
                >
                  Comment
                </Button>
              </div>
            </div>
          </section>
        </DialogBody>

        <DialogFooter>
          <div className="flex w-full items-center gap-2">
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              Delete Card
            </Button>
            <Button variant="muted" onClick={archiveAndClose}>
              <Archive />
              Archive Card
            </Button>
            <div className="flex-1" />
            <DialogClose asChild>
              <Button variant="accent">Done</Button>
            </DialogClose>
          </div>
        </DialogFooter>
      </DialogContent>

      <AlertDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${task.title}"?`}
        description={
          subtasks.length > 0
            ? `The card, its ${subtasks.length} subtask${subtasks.length === 1 ? "" : "s"}, comments and attached files will be permanently deleted.`
            : "The card, its comments and its attached files will be permanently deleted."
        }
        confirmLabel="Delete Card"
        confirmVariant="destructive"
        onConfirm={deleteTask}
      />
    </Dialog>
  );
}
