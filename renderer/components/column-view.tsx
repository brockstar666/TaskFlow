import * as React from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import {
  AlertDialog,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Text,
  Textarea,
} from "@glaze/core/components";
import { cn } from "@glaze/core/utils";

import { NamePromptDialog } from "./name-prompt-dialog";
import { TaskCard } from "./task-card";
import { hasTaskPayload, TASK_MIME, type TaskDragState } from "../lib/drag";
import type { BoardColumn, Label, Task } from "../lib/types";
import { clearTaskAttachments, useWorkspaceWriter } from "../lib/workspace-hooks";
import {
  addSubtask,
  addTask,
  archiveColumnTasks,
  archiveTask,
  createTask,
  makeSubtask,
  mapColumn,
  mapTask,
  moveColumn,
  moveTask,
  moveTaskWithin,
  promoteSubtask,
  removeColumn,
  removeTask,
  resolveLabels,
  setTaskCompleted,
  subtasksOf,
  type TaskGroup,
} from "../lib/workspace-ops";

function DropIndicator() {
  return <div className="h-0.5 shrink-0 rounded-full bg-accent" />;
}

interface AddCardComposerProps {
  onAdd: (title: string) => void;
  startActive?: boolean;
  label?: string;
  placeholder?: string;
  onDismiss?: () => void;
}

function AddCardComposer({
  onAdd,
  startActive = false,
  label = "Add card",
  placeholder = "What needs doing?",
  onDismiss,
}: AddCardComposerProps) {
  const [active, setActive] = React.useState(startActive);
  const [value, setValue] = React.useState("");

  function submit() {
    const title = value.trim();
    if (title.length === 0) {
      cancel();
      return;
    }
    onAdd(title);
    setValue("");
  }

  function cancel() {
    setActive(false);
    setValue("");
    onDismiss?.();
  }

  if (!active) {
    return (
      <Button
        variant="transparent"
        size="small"
        className="w-full justify-start"
        onClick={() => setActive(true)}
      >
        <Plus />
        {label}
      </Button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        autoFocus
        size="small"
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            cancel();
            return;
          }
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center gap-1.5">
        <Button size="small" disabled={value.trim().length === 0} onClick={submit}>
          Add
        </Button>
        <Button size="small" variant="transparent" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface ColumnViewProps {
  boardId: string;
  column: BoardColumn;
  columns: BoardColumn[];
  labels: Label[];
  visibleGroups: TaskGroup[];
  isFiltered: boolean;
  dragState: TaskDragState | null;
  onDraggingTaskChange: (taskId: string | null) => void;
  onOpenTask: (taskId: string) => void;
  onMakeSubtask: (task: Task) => void;
}

export function ColumnView({
  boardId,
  column,
  columns,
  labels,
  visibleGroups,
  isFiltered,
  dragState,
  onDraggingTaskChange,
  onOpenTask,
  onMakeSubtask,
}: ColumnViewProps) {
  const write = useWorkspaceWriter();
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const [dropIndex, setDropIndex] = React.useState<number | null>(null);
  const [subtaskComposerFor, setSubtaskComposerFor] = React.useState<string | null>(null);
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [confirmDeleteColumn, setConfirmDeleteColumn] = React.useState(false);
  const [pendingDeleteTask, setPendingDeleteTask] = React.useState<Task | null>(null);

  const position = columns.findIndex((candidate) => candidate.id === column.id);
  const activeTaskCount = column.tasks.filter((task) => task.archivedAt === null).length;

  /** Translate a position in the (possibly filtered) group list to the real list. */
  function toFullIndex(displayIndex: number): number {
    if (displayIndex >= visibleGroups.length) return column.tasks.length;
    const taskId = visibleGroups[displayIndex].task.id;
    const index = column.tasks.findIndex((task) => task.id === taskId);
    return index === -1 ? column.tasks.length : index;
  }

  /** Drops land between whole groups, so a parent never separates from its subtasks. */
  function computeDropIndex(clientY: number): number {
    const list = listRef.current;
    if (!list) return visibleGroups.length;
    const groups = Array.from(list.querySelectorAll<HTMLElement>("[data-task-group]"));
    for (let index = 0; index < groups.length; index += 1) {
      const rect = groups[index].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return index;
    }
    return groups.length;
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (!hasTaskPayload(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropIndex(computeDropIndex(event.clientY));
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDropIndex(null);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!hasTaskPayload(event.dataTransfer)) return;
    event.preventDefault();
    const taskId = event.dataTransfer.getData(TASK_MIME);
    const targetIndex = toFullIndex(computeDropIndex(event.clientY));
    setDropIndex(null);
    onDraggingTaskChange(null);
    if (taskId.length === 0) return;
    write((workspace) => moveTask(workspace, boardId, taskId, column.id, targetIndex));
  }

  /** Can the card being dragged become a subtask of `target`? */
  function canAcceptNest(target: Task): boolean {
    if (!dragState) return false;
    if (target.parentId !== null) return false;
    if (dragState.taskId === target.id || dragState.parentId === target.id) return false;
    return !dragState.hasSubtasks;
  }

  function nest(draggedTaskId: string, parentId: string) {
    setDropIndex(null);
    onDraggingTaskChange(null);
    write((workspace) => makeSubtask(workspace, boardId, draggedTaskId, parentId));
  }

  async function deleteTask(task: Task) {
    const ids = [task.id, ...subtasksOf(column, task.id).map((subtask) => subtask.id)];
    await Promise.all(ids.map((id) => clearTaskAttachments(id).catch(() => undefined)));
    write((workspace) => removeTask(workspace, boardId, task.id));
  }

  async function deleteColumn() {
    await Promise.all(
      column.tasks.map((task) => clearTaskAttachments(task.id).catch(() => undefined)),
    );
    write((workspace) => removeColumn(workspace, boardId, column.id));
  }

  function renderCard(task: Task, subtasks: Task[], nested: boolean) {
    return (
      <TaskCard
        key={task.id}
        task={task}
        labels={resolveLabels(labels, task.labelIds)}
        columns={columns}
        currentColumnId={column.id}
        subtasks={subtasks}
        nested={nested}
        dragging={
          dragState?.taskId === task.id ||
          (nested && task.parentId !== null && dragState?.taskId === task.parentId)
        }
        nestTarget={canAcceptNest(task)}
        onOpen={() => onOpenTask(task.id)}
        onToggleComplete={(completed) =>
          write((workspace) => setTaskCompleted(workspace, boardId, task.id, completed))
        }
        onDragStart={() => onDraggingTaskChange(task.id)}
        onDragEnd={() => onDraggingTaskChange(null)}
        onNest={(draggedTaskId) => nest(draggedTaskId, task.id)}
        onNestHoverChange={(active) => {
          if (active) setDropIndex(null);
        }}
        onMoveToColumn={(columnId) =>
          write((workspace) =>
            moveTask(workspace, boardId, task.id, columnId, Number.MAX_SAFE_INTEGER),
          )
        }
        onMoveWithin={(delta) =>
          write((workspace) => moveTaskWithin(workspace, boardId, task.id, delta))
        }
        onAddSubtask={() => setSubtaskComposerFor(task.id)}
        onMakeSubtask={() => onMakeSubtask(task)}
        onPromote={() => write((workspace) => promoteSubtask(workspace, boardId, task.id))}
        onArchive={() => write((workspace) => archiveTask(workspace, boardId, task.id))}
        onDelete={() => setPendingDeleteTask(task)}
        onSetDueDate={(dueDate) =>
          write((workspace) =>
            mapTask(workspace, boardId, task.id, (current) => ({ ...current, dueDate })),
          )
        }
      />
    );
  }

  const pendingDeleteSubtasks =
    pendingDeleteTask === null ? 0 : subtasksOf(column, pendingDeleteTask.id).length;

  return (
    <section className="flex w-72 shrink-0 flex-col gap-2 rounded-panel bg-well p-2">
      <header className="flex items-center gap-2 pl-1">
        <Text variant="small-strong" truncate className="min-w-0 flex-1">
          {column.name}
        </Text>
        <Text variant="small" color="tertiary" className="shrink-0 tabular-nums">
          {activeTaskCount}
        </Text>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              iconOnly
              variant="transparent"
              size="small"
              aria-label={`${column.name} column actions`}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon="pencil" onSelect={() => setRenameOpen(true)}>
              Rename Column
            </DropdownMenuItem>
            <DropdownMenuItem
              icon="arrow.left"
              disabled={position <= 0}
              onSelect={() => write((workspace) => moveColumn(workspace, boardId, column.id, -1))}
            >
              Move Left
            </DropdownMenuItem>
            <DropdownMenuItem
              icon="arrow.right"
              disabled={position === columns.length - 1}
              onSelect={() => write((workspace) => moveColumn(workspace, boardId, column.id, 1))}
            >
              Move Right
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              icon="archivebox"
              disabled={activeTaskCount === 0}
              onSelect={() =>
                write((workspace) => archiveColumnTasks(workspace, boardId, column.id))
              }
            >
              Archive All Cards
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              icon="trash"
              color="red"
              onSelect={() => setConfirmDeleteColumn(true)}
            >
              Delete Column
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div
        ref={listRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn("flex flex-col gap-1.5", visibleGroups.length === 0 && "min-h-20")}
      >
        {visibleGroups.map((group, index) => (
          <React.Fragment key={group.task.id}>
            {dropIndex === index ? <DropIndicator /> : null}
            <div data-task-group={group.task.id} className="flex flex-col gap-1">
              {renderCard(group.task, group.subtasks, false)}

              {group.subtasks.length > 0 || subtaskComposerFor === group.task.id ? (
                <div className="ml-2.5 flex flex-col gap-1 border-l border-separator pl-2">
                  {group.subtasks.map((subtask) => renderCard(subtask, [], true))}

                  {subtaskComposerFor === group.task.id ? (
                    <AddCardComposer
                      startActive
                      placeholder="What is the next step?"
                      onDismiss={() => setSubtaskComposerFor(null)}
                      onAdd={(title) =>
                        write((workspace) =>
                          addSubtask(
                            workspace,
                            boardId,
                            column.id,
                            group.task.id,
                            createTask(title, group.task.id),
                          ),
                        )
                      }
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          </React.Fragment>
        ))}

        {dropIndex !== null && dropIndex >= visibleGroups.length ? <DropIndicator /> : null}

        {visibleGroups.length === 0 ? (
          <div className="flex h-20 items-center justify-center rounded-card border border-dashed border-separator">
            <Text variant="small" color="quaternary">
              {isFiltered ? "No matches" : "Drop cards here"}
            </Text>
          </div>
        ) : null}
      </div>

      <AddCardComposer
        onAdd={(title) =>
          write((workspace) => addTask(workspace, boardId, column.id, createTask(title)))
        }
      />

      <NamePromptDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title="Rename Column"
        label="Column name"
        confirmLabel="Rename"
        initialValue={column.name}
        onSubmit={(name) =>
          write((workspace) =>
            mapColumn(workspace, boardId, column.id, (current) => ({ ...current, name })),
          )
        }
      />

      <AlertDialog
        open={confirmDeleteColumn}
        onOpenChange={setConfirmDeleteColumn}
        title={`Delete "${column.name}"?`}
        description="The column and every card in it, including comments and attached files, will be permanently deleted."
        confirmLabel="Delete Column"
        confirmVariant="destructive"
        onConfirm={deleteColumn}
      />

      <AlertDialog
        open={pendingDeleteTask !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteTask(null);
        }}
        title={pendingDeleteTask ? `Delete "${pendingDeleteTask.title}"?` : "Delete card?"}
        description={
          pendingDeleteSubtasks > 0
            ? `The card, its ${pendingDeleteSubtasks} subtask${pendingDeleteSubtasks === 1 ? "" : "s"}, comments and attached files will be permanently deleted.`
            : "The card, its comments and its attached files will be permanently deleted."
        }
        confirmLabel="Delete Card"
        confirmVariant="destructive"
        onConfirm={async () => {
          if (pendingDeleteTask) await deleteTask(pendingDeleteTask);
          setPendingDeleteTask(null);
        }}
      />
    </section>
  );
}
