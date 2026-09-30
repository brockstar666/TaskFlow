import * as React from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Flag,
  ListTree,
  MessageSquare,
  Paperclip,
} from "lucide-react";
import {
  Badge,
  Checkbox,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuTrigger,
  Text,
} from "@glaze/core/components";
import { cn } from "@glaze/core/utils";

import { hasTaskPayload, isOverNestZone, TASK_MIME } from "../lib/drag";
import { addDaysIso, daysUntil, formatDueDate, todayIso } from "../lib/format";
import type { BoardColumn, Label, Priority, Task } from "../lib/types";

type BadgeColor = "secondary" | "blue" | "orange" | "red";

const PRIORITY_LABEL: Record<Priority, string> = {
  none: "",
  low: "Low",
  medium: "Medium",
  high: "High",
};

const PRIORITY_COLOR: Record<Priority, BadgeColor> = {
  none: "secondary",
  low: "blue",
  medium: "orange",
  high: "red",
};

function dueDateColor(dueDate: string): BadgeColor {
  const offset = daysUntil(dueDate);
  if (offset === null) return "secondary";
  if (offset < 0) return "red";
  if (offset <= 1) return "orange";
  return "secondary";
}

interface SubtaskBadgeProps {
  title: string;
  done: number;
  total: number;
  collapsed: boolean;
  /** Omitted when folding is unavailable (e.g. while the board is filtered). */
  onToggleCollapsed?: () => void;
}

/**
 * The `done/total` subtask badge. On a parent it doubles as the disclosure control
 * that folds its subtasks into the card, shared by real and ghost parent cards.
 */
export function SubtaskBadge({
  title,
  done,
  total,
  collapsed,
  onToggleCollapsed,
}: SubtaskBadgeProps) {
  const badge = (
    <Badge color="secondary">
      <ListTree />
      {done}/{total}
      {onToggleCollapsed ? collapsed ? <ChevronRight /> : <ChevronDown /> : null}
    </Badge>
  );
  if (!onToggleCollapsed) return badge;

  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={collapsed ? `Show subtasks of ${title}` : `Hide subtasks of ${title}`}
      title={collapsed ? "Show Subtasks" : "Hide Subtasks"}
      // The badge sits inside a clickable, draggable card; keep its clicks its own.
      onClick={(event) => {
        event.stopPropagation();
        onToggleCollapsed();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className="flex cursor-default rounded-full hover:opacity-75 focus-visible:outline-2 focus-visible:outline-ring"
    >
      {badge}
    </button>
  );
}

interface TaskCardProps {
  task: Task;
  labels: Label[];
  columns: BoardColumn[];
  currentColumnId: string;
  /** This card's own subtasks; always empty for a subtask card. */
  subtasks: Task[];
  nested: boolean;
  /** Whether this parent's subtasks are folded into it. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  dragging: boolean;
  /** Whether the card being dragged right now may be dropped onto this one. */
  nestTarget: boolean;
  onOpen: () => void;
  onToggleComplete: (completed: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onNest: (draggedTaskId: string) => void;
  onNestHoverChange: (active: boolean) => void;
  onMoveToColumn: (columnId: string) => void;
  onMoveWithin: (delta: number) => void;
  onAddSubtask: () => void;
  onMakeSubtask: () => void;
  onPromote: () => void;
  onArchive: () => void;
  onDelete: () => void;
  /** `null` clears the date; values are local `yyyy-MM-dd`. */
  onSetDueDate: (dueDate: string | null) => void;
}

export function TaskCard({
  task,
  labels,
  columns,
  currentColumnId,
  subtasks,
  nested,
  collapsed = false,
  onToggleCollapsed,
  dragging,
  nestTarget,
  onOpen,
  onToggleComplete,
  onDragStart,
  onDragEnd,
  onNest,
  onNestHoverChange,
  onMoveToColumn,
  onMoveWithin,
  onAddSubtask,
  onMakeSubtask,
  onPromote,
  onArchive,
  onDelete,
  onSetDueDate,
}: TaskCardProps) {
  const [nestHover, setNestHover] = React.useState(false);

  const doneSubtasks = subtasks.filter((subtask) => subtask.completed).length;
  const hasMeta =
    task.priority !== "none" ||
    task.dueDate !== null ||
    labels.length > 0 ||
    subtasks.length > 0 ||
    task.comments.length > 0 ||
    task.attachments.length > 0;

  function setHover(active: boolean) {
    setNestHover(active);
    onNestHoverChange(active);
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-task-card={task.id}
          data-subtask-of={task.parentId ?? undefined}
          draggable
          role="button"
          tabIndex={0}
          aria-label={nested ? `${task.title} (subtask)` : task.title}
          onDragStart={(event) => {
            event.dataTransfer.setData(TASK_MIME, task.id);
            event.dataTransfer.setData("text/plain", task.title);
            event.dataTransfer.effectAllowed = "move";
            onDragStart();
          }}
          onDragEnd={() => {
            setHover(false);
            onDragEnd();
          }}
          // Taking the drop here — rather than letting the column place the card in
          // the list — is what nests one card under another.
          onDragOver={(event) => {
            if (!nestTarget || !hasTaskPayload(event.dataTransfer)) return;
            // Near an edge the column places the card above or below this one instead.
            if (!isOverNestZone(event)) {
              if (nestHover) setHover(false);
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            if (!nestHover) setHover(true);
          }}
          onDragLeave={(event) => {
            const next = event.relatedTarget as Node | null;
            if (next && event.currentTarget.contains(next)) return;
            if (nestHover) setHover(false);
          }}
          onDrop={(event) => {
            if (!nestTarget || !hasTaskPayload(event.dataTransfer) || !isOverNestZone(event)) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            const draggedTaskId = event.dataTransfer.getData(TASK_MIME);
            setHover(false);
            if (draggedTaskId.length > 0) onNest(draggedTaskId);
          }}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            onOpen();
          }}
          className={cn(
            "flex cursor-default flex-col gap-2 rounded-card border border-secondary bg-control-subtle hover:bg-list-hover focus-visible:outline-2 focus-visible:outline-ring",
            nested ? "gap-1.5 px-2 py-1.5" : "px-2.5 py-2",
            dragging && "opacity-40",
            nestHover && "border-accent bg-list-selection",
          )}
        >
          <div className="flex items-start gap-2">
            {/* The checkbox is a nested control, so keep its clicks off the card. */}
            <span
              className="shrink-0 pt-px"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <Checkbox
                checked={task.completed}
                onCheckedChange={(checked) => onToggleComplete(checked === true)}
                aria-label={`Mark ${task.title} complete`}
              />
            </span>
            <Text
              variant={nested ? "small" : "regular"}
              color={task.completed ? "tertiary" : "primary"}
              className={cn("line-clamp-3 min-w-0 flex-1", task.completed && "line-through")}
            >
              {task.title}
            </Text>
          </div>

          {hasMeta ? (
            <div className="flex flex-wrap items-center gap-1.5 pl-6">
              {subtasks.length > 0 ? (
                <SubtaskBadge
                  title={task.title}
                  done={doneSubtasks}
                  total={subtasks.length}
                  collapsed={collapsed}
                  onToggleCollapsed={onToggleCollapsed}
                />
              ) : null}

              {task.priority !== "none" ? (
                <Badge color={PRIORITY_COLOR[task.priority]}>
                  <Flag />
                  {PRIORITY_LABEL[task.priority]}
                </Badge>
              ) : null}

              {task.dueDate ? (
                <Badge color={dueDateColor(task.dueDate)}>
                  <CalendarDays />
                  {formatDueDate(task.dueDate)}
                </Badge>
              ) : null}

              {labels.map((label) => (
                <Badge key={label.id} color={label.color}>
                  {label.name}
                </Badge>
              ))}

              {task.comments.length > 0 ? (
                <span className="flex items-center gap-1">
                  <MessageSquare className="size-3.5 shrink-0 text-tertiary" />
                  <Text variant="small" color="tertiary" className="tabular-nums">
                    {task.comments.length}
                  </Text>
                </span>
              ) : null}

              {task.attachments.length > 0 ? (
                <span className="flex items-center gap-1">
                  <Paperclip className="size-3.5 shrink-0 text-tertiary" />
                  <Text variant="small" color="tertiary" className="tabular-nums">
                    {task.attachments.length}
                  </Text>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem icon="square.and.pencil" onSelect={onOpen}>
          Open Card
        </ContextMenuItem>
        <ContextMenuItem
          icon={task.completed ? "circle" : "checkmark.circle"}
          onSelect={() => onToggleComplete(!task.completed)}
        >
          {task.completed ? "Mark as Not Done" : "Mark as Done"}
        </ContextMenuItem>
        <ContextMenuSub label="Due Date" icon="calendar">
          <ContextMenuItem onSelect={() => onSetDueDate(todayIso())}>Today</ContextMenuItem>
          <ContextMenuItem onSelect={() => onSetDueDate(addDaysIso(1))}>Tomorrow</ContextMenuItem>
          <ContextMenuItem onSelect={() => onSetDueDate(addDaysIso(7))}>Next Week</ContextMenuItem>
          <ContextMenuItem disabled={task.dueDate === null} onSelect={() => onSetDueDate(null)}>
            Clear Due Date
          </ContextMenuItem>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem icon="arrow.up" onSelect={() => onMoveWithin(-1)}>
          Move Up
        </ContextMenuItem>
        <ContextMenuItem icon="arrow.down" onSelect={() => onMoveWithin(1)}>
          Move Down
        </ContextMenuItem>
        {/* A subtask can move columns on its own now; its parent follows it. */}
        <ContextMenuSub label="Move to Column" icon="tray.full">
          {columns.map((column) => (
            <ContextMenuItem
              key={column.id}
              disabled={column.id === currentColumnId}
              onSelect={() => onMoveToColumn(column.id)}
            >
              {column.name}
            </ContextMenuItem>
          ))}
        </ContextMenuSub>
        <ContextMenuSeparator />
        {nested ? (
          <ContextMenuItem icon="arrow.turn.up.left" onSelect={onPromote}>
            Promote to Card
          </ContextMenuItem>
        ) : (
          <>
            <ContextMenuItem icon="plus.circle" onSelect={onAddSubtask}>
              Add Subtask
            </ContextMenuItem>
            {subtasks.length === 0 ? (
              <ContextMenuItem icon="arrow.turn.down.right" onSelect={onMakeSubtask}>
                Make Subtask of…
              </ContextMenuItem>
            ) : null}
            {subtasks.length > 0 && onToggleCollapsed ? (
              <ContextMenuItem
                icon={collapsed ? "chevron.down" : "chevron.right"}
                onSelect={onToggleCollapsed}
              >
                {collapsed ? "Show Subtasks" : "Hide Subtasks"}
              </ContextMenuItem>
            ) : null}
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem icon="archivebox" onSelect={onArchive}>
          {nested ? "Archive Subtask" : "Archive Card"}
        </ContextMenuItem>
        <ContextMenuItem icon="trash" color="red" onSelect={onDelete}>
          {nested ? "Delete Subtask" : "Delete Card"}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
