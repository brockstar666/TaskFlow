import * as React from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Archive, MoreHorizontal, Plus } from "lucide-react";
import {
  AlertDialog,
  Button,
  Callout,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ScrollArea,
  Text,
  ToolbarSearchButton,
} from "@glaze/core/components";

import { ArchivedCardsDialog } from "../components/archived-cards-dialog";
import { ColumnView } from "../components/column-view";
import { ManageLabelsDialog } from "../components/manage-labels-dialog";
import { NamePromptDialog } from "../components/name-prompt-dialog";
import { ParentPickerDialog } from "../components/parent-picker-dialog";
import { TaskDetailDialog } from "../components/task-detail-dialog";
import { BoardFilterMenu } from "../components/board-filter-menu";
import { setCollapsed, useCollapsedParents } from "../lib/collapsed-subtasks";
import type { TaskDragState } from "../lib/drag";
import { emptyCriteria, isCriteriaActive, matchesCriteria } from "../lib/filters";
import { errorMessage } from "../lib/ipc";
import type { FilterCriteria, Task } from "../lib/types";
import { clearTaskAttachments, useWorkspace, useWorkspaceWriter } from "../lib/workspace-hooks";
import {
  archiveBoard,
  collectArchivedTasks,
  collectTaskIds,
  createColumn,
  findBoard,
  findTask,
  makeSubtask,
  mapBoard,
  matchesQuery,
  removeBoard,
  resolveLabels,
  restoreBoard,
  subtasksOfBoard,
  visibleTaskGroups,
} from "../lib/workspace-ops";

function ColumnSkeleton() {
  return (
    <div className="flex w-72 shrink-0 flex-col gap-2 rounded-panel bg-well p-2">
      <div className="h-5 w-24 rounded-control bg-control-subtle" />
      <div className="h-16 rounded-card bg-control-subtle" />
      <div className="h-16 rounded-card bg-control-subtle" />
    </div>
  );
}

export function BoardView() {
  const { boardId } = useParams({ from: "/boards/$boardId" });
  const { task: openTaskId } = useSearch({ from: "/boards/$boardId" });
  const navigate = useNavigate();
  const { data: workspace, isPending, error } = useWorkspace();
  const write = useWorkspaceWriter();
  const collapsedParents = useCollapsedParents();

  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<FilterCriteria>(emptyCriteria);
  const [addColumnOpen, setAddColumnOpen] = React.useState(false);
  const [renameBoardOpen, setRenameBoardOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [manageLabelsOpen, setManageLabelsOpen] = React.useState(false);
  const [confirmDeleteBoard, setConfirmDeleteBoard] = React.useState(false);
  const [draggingTaskId, setDraggingTaskId] = React.useState<string | null>(null);
  const [nestingTask, setNestingTask] = React.useState<Task | null>(null);

  const board = workspace ? findBoard(workspace, boardId) : undefined;
  const openTask = board && openTaskId ? findTask(board, openTaskId) : undefined;
  const isFiltered = query.trim().length > 0 || isCriteriaActive(filter);

  // A card has to know what is in flight to decide whether it can take it as a
  // subtask, which `dragover` cannot read from the payload itself.
  const dragged = board && draggingTaskId ? findTask(board, draggingTaskId) : undefined;
  const dragState: TaskDragState | null = dragged
    ? {
        taskId: dragged.task.id,
        parentId: dragged.task.parentId,
        hasSubtasks: board !== undefined && subtasksOfBoard(board, dragged.task.id).length > 0,
      }
    : null;

  const goToTask = React.useCallback(
    (taskId: string) => {
      void navigate({ to: "/boards/$boardId", params: { boardId }, search: { task: taskId } });
    },
    [boardId, navigate],
  );

  const closeTask = React.useCallback(() => {
    void navigate({
      to: "/boards/$boardId",
      params: { boardId },
      search: {},
      replace: true,
    });
  }, [boardId, navigate]);

  async function deleteBoard() {
    if (!board) return;
    await Promise.all(
      collectTaskIds(board).map((taskId) => clearTaskAttachments(taskId).catch(() => undefined)),
    );
    write((current) => removeBoard(current, boardId));
    void navigate({ to: "/" });
  }

  if (isPending) {
    return (
      <ScrollArea className="h-full" scrollbars="both" title="Board">
        <div className="flex items-start gap-3 px-4 pb-6">
          <ColumnSkeleton />
          <ColumnSkeleton />
          <ColumnSkeleton />
        </div>
      </ScrollArea>
    );
  }

  if (error) {
    return (
      <ScrollArea className="h-full" title="Board">
        <EmptyState
          placement="viewport"
          title="Could not load your boards"
          description={errorMessage(error)}
        />
      </ScrollArea>
    );
  }

  if (!board) {
    return (
      <ScrollArea className="h-full" title="Board">
        <EmptyState
          placement="viewport"
          title="Board not found"
          description="It may have been deleted. Pick another board from the sidebar."
          actions={<Button onClick={() => void navigate({ to: "/" })}>Go to first board</Button>}
        />
      </ScrollArea>
    );
  }

  const openCount = board.columns.reduce(
    (total, column) =>
      total + column.tasks.filter((task) => !task.completed && task.archivedAt === null).length,
    0,
  );
  const doneCount = board.columns.reduce(
    (total, column) =>
      total + column.tasks.filter((task) => task.completed && task.archivedAt === null).length,
    0,
  );
  const archivedCount = collectArchivedTasks(board).length;
  const parentIds = new Set(
    board.columns.flatMap((column) =>
      column.tasks.flatMap((task) =>
        task.parentId !== null && task.archivedAt === null ? [task.parentId] : [],
      ),
    ),
  );
  const anyExpanded = [...parentIds].some((id) => !collapsedParents.has(id));
  const anyCollapsed = [...parentIds].some((id) => collapsedParents.has(id));
  // Labels are shared by every board, so they live on the workspace.
  const labels = workspace?.labels ?? [];

  return (
    <div className="relative h-full">
      <ScrollArea
        className="h-full"
        scrollbars="both"
        title={board.name}
        subtitle={`${openCount} open · ${doneCount} done`}
        actions={
          <>
            <ToolbarSearchButton value={query} onChange={setQuery} />
            <BoardFilterMenu labels={labels} criteria={filter} onChange={setFilter} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button iconOnly aria-label="Board actions">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem icon="plus.rectangle" onSelect={() => setAddColumnOpen(true)}>
                  Add Column
                </DropdownMenuItem>
                <DropdownMenuItem icon="pencil" onSelect={() => setRenameBoardOpen(true)}>
                  Rename Board
                </DropdownMenuItem>
                <DropdownMenuItem icon="tag" onSelect={() => setManageLabelsOpen(true)}>
                  Manage Labels…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  icon="chevron.right"
                  disabled={!anyExpanded}
                  onSelect={() => setCollapsed(parentIds, true)}
                >
                  Collapse All Subtasks
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon="chevron.down"
                  disabled={!anyCollapsed}
                  onSelect={() => setCollapsed(parentIds, false)}
                >
                  Expand All Subtasks
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon="archivebox" onSelect={() => setArchiveOpen(true)}>
                  Archived Cards{archivedCount > 0 ? ` (${archivedCount})` : ""}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {board.archivedAt === null ? (
                  <DropdownMenuItem
                    icon="archivebox"
                    onSelect={() => {
                      write((current) => archiveBoard(current, boardId));
                      // The board leaves the list, so move on to the next one.
                      void navigate({ to: "/" });
                    }}
                  >
                    Archive Board
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    icon="arrow.uturn.backward"
                    onSelect={() => write((current) => restoreBoard(current, boardId))}
                  >
                    Restore Board
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  icon="trash"
                  color="red"
                  onSelect={() => setConfirmDeleteBoard(true)}
                >
                  Delete Board
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        {board.archivedAt !== null ? (
          <div className="px-4 pb-3">
            <Callout
              icon={<Archive />}
              actions={
                <Button
                  size="small"
                  onClick={() => write((current) => restoreBoard(current, boardId))}
                >
                  Restore Board
                </Button>
              }
            >
              This board is archived. Its cards are left out of filters and smart lists until you
              restore it.
            </Callout>
          </div>
        ) : null}

        {board.columns.length === 0 ? (
          <EmptyState
            placement="viewport"
            title="No columns yet"
            description="Columns are the stages a card moves through, like To Do, In Progress and Done."
            actions={<Button onClick={() => setAddColumnOpen(true)}>Add column</Button>}
          />
        ) : (
          <div className="flex items-start gap-3 px-4 pb-6">
            {board.columns.map((column) => (
              <ColumnView
                key={column.id}
                boardId={boardId}
                column={column}
                columns={board.columns}
                labels={labels}
                visibleGroups={visibleTaskGroups(board, column, (task) => {
                  const resolved = resolveLabels(labels, task.labelIds);
                  return (
                    matchesQuery(task, query, resolved) && matchesCriteria(task, filter, resolved)
                  );
                })}
                isFiltered={isFiltered}
                dragState={dragState}
                onDraggingTaskChange={setDraggingTaskId}
                onOpenTask={goToTask}
                onMakeSubtask={setNestingTask}
              />
            ))}

            <Button
              variant="transparent"
              className="w-56 shrink-0 justify-start"
              onClick={() => setAddColumnOpen(true)}
            >
              <Plus />
              Add column
            </Button>
          </div>
        )}

        {isFiltered ? (
          <div className="px-4 pb-4">
            <Text variant="small" color="tertiary">
              {query.trim().length > 0
                ? `Filtering by “${query.trim()}” — clear the search to drag cards between columns accurately.`
                : "Cards are filtered — clear the filter to drag cards between columns accurately."}
            </Text>
          </div>
        ) : null}
      </ScrollArea>

      {openTask ? (
        <TaskDetailDialog
          key={openTask.task.id}
          boardId={boardId}
          board={board}
          labels={labels}
          column={openTask.column}
          task={openTask.task}
          onClose={closeTask}
          onOpenTask={goToTask}
          onMakeSubtask={() => setNestingTask(openTask.task)}
        />
      ) : null}

      <NamePromptDialog
        open={addColumnOpen}
        onOpenChange={setAddColumnOpen}
        title="Add Column"
        label="Column name"
        placeholder="In Review"
        confirmLabel="Add Column"
        onSubmit={(name) =>
          write((current) =>
            mapBoard(current, boardId, (target) => ({
              ...target,
              columns: [...target.columns, createColumn(name)],
            })),
          )
        }
      />

      <NamePromptDialog
        open={renameBoardOpen}
        onOpenChange={setRenameBoardOpen}
        title="Rename Board"
        label="Board name"
        confirmLabel="Rename"
        initialValue={board.name}
        onSubmit={(name) =>
          write((current) => mapBoard(current, boardId, (target) => ({ ...target, name })))
        }
      />

      <AlertDialog
        open={confirmDeleteBoard}
        onOpenChange={setConfirmDeleteBoard}
        title={`Delete "${board.name}"?`}
        description="The board and every card on it, including comments and attached files, will be permanently deleted."
        confirmLabel="Delete Board"
        confirmVariant="destructive"
        onConfirm={deleteBoard}
      />

      <ArchivedCardsDialog
        boardId={boardId}
        board={board}
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
      />

      {workspace ? (
        <ManageLabelsDialog
          workspace={workspace}
          open={manageLabelsOpen}
          onOpenChange={setManageLabelsOpen}
        />
      ) : null}

      {nestingTask ? (
        <ParentPickerDialog
          key={nestingTask.id}
          board={board}
          task={nestingTask}
          onOpenChange={() => setNestingTask(null)}
          onSelect={(parentId) => {
            write((current) => makeSubtask(current, boardId, nestingTask.id, parentId));
            setNestingTask(null);
          }}
        />
      ) : null}
    </div>
  );
}
