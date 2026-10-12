/**
 * The view behind a sidebar filter or smart list: every matching card in the
 * workspace, grouped by board.
 *
 * Cards open in the same detail dialog the board uses, so a list is a real place to
 * work rather than a read-only report. The open card is `?task=<id>` search state,
 * matching the board route. A view that offers a calendar (Scheduled) also keeps
 * `?view=calendar&month=yyyy-MM` there.
 */

import * as React from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { CalendarDays, List as ListIcon, MoreHorizontal } from "lucide-react";
import {
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  List,
  ScrollArea,
  SegmentedControl,
  SegmentedControlItem,
  Text,
  ToolbarSearchButton,
} from "@glaze/core/components";
import { cn } from "@glaze/core/utils";

import { DueCalendar } from "../components/due-calendar";
import { ParentPickerDialog } from "../components/parent-picker-dialog";
import { SmartListDialog } from "../components/smart-list-dialog";
import { TaskDetailDialog } from "../components/task-detail-dialog";
import {
  byDueDate,
  collectMatches,
  findBuiltInFilter,
  findSmartList,
  removeSmartList,
  SMART_LIST_ICON_COLOR,
  SMART_LIST_ICON_COMPONENT,
  updateSmartList,
  type CardMatch,
} from "../lib/filters";
import { daysUntil, formatDueDate, toMonthKey } from "../lib/format";
import type { Board, FilterCriteria, Task, Workspace } from "../lib/types";
import { useWorkspace, useWorkspaceWriter } from "../lib/workspace-hooks";
import { makeSubtask, matchesQuery, resolveLabels, setTaskCompleted } from "../lib/workspace-ops";

function dueDateColor(dueDate: string): "secondary" | "orange" | "red" {
  const offset = daysUntil(dueDate);
  if (offset === null) return "secondary";
  if (offset < 0) return "red";
  if (offset <= 1) return "orange";
  return "secondary";
}

function RowSkeleton() {
  return <div className="h-11 rounded-card bg-well" />;
}

interface CardListViewProps {
  title: string;
  icon: React.ReactNode;
  criteria: FilterCriteria;
  /** Present for a smart list; its edit and delete actions live in the toolbar. */
  smartListId?: string;
  /** Offer the month calendar as a second view. */
  calendar?: boolean;
}

function CardListView({ title, icon, criteria, smartListId, calendar = false }: CardListViewProps) {
  const navigate = useNavigate();
  const { data: workspace, isPending } = useWorkspace();
  const write = useWorkspaceWriter();

  const [query, setQuery] = React.useState("");
  const [editOpen, setEditOpen] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [nesting, setNesting] = React.useState<{ board: Board; task: Task } | null>(null);

  const search = useSearch({ strict: false });
  const openTaskId = search.task;
  const view = calendar && search.view === "calendar" ? "calendar" : "list";
  const month = search.month ?? toMonthKey(new Date());

  const matches = React.useMemo(() => {
    if (!workspace) return [];
    const found = collectMatches(workspace, criteria).filter((match) =>
      matchesQuery(match.task, query, resolveLabels(workspace.labels, match.task.labelIds)),
    );
    return [...found].sort(byDueDate);
  }, [workspace, criteria, query]);

  const openMatch = openTaskId ? (findAnywhere(workspace, openTaskId) ?? undefined) : undefined;

  const boards = React.useMemo(() => {
    const grouped = new Map<string, { board: Board; cards: CardMatch[] }>();
    for (const match of matches) {
      const entry = grouped.get(match.board.id);
      if (entry) entry.cards.push(match);
      else grouped.set(match.board.id, { board: match.board, cards: [match] });
    }
    return [...grouped.values()];
  }, [matches]);

  // Search updates keep the rest of the URL state, so opening a card from the
  // calendar does not drop you back into the list.
  const setOpenTask = React.useCallback(
    (taskId: string | undefined) => {
      void navigate({
        to: ".",
        search: (previous) => ({ ...previous, task: taskId }),
        replace: taskId === undefined,
      });
    },
    [navigate],
  );

  const setView = React.useCallback(
    (next: string) => {
      void navigate({
        to: ".",
        search: (previous) => ({
          ...previous,
          view: next === "calendar" ? ("calendar" as const) : undefined,
        }),
        replace: true,
      });
    },
    [navigate],
  );

  const setMonth = React.useCallback(
    (next: string) => {
      void navigate({
        to: ".",
        search: (previous) => ({ ...previous, month: next }),
        replace: true,
      });
    },
    [navigate],
  );

  function toggleComplete(match: CardMatch, completed: boolean) {
    write((current) => setTaskCompleted(current, match.board.id, match.task.id, completed));
  }

  const labels = workspace?.labels ?? [];

  return (
    <div className="relative h-full">
      <ScrollArea
        className="h-full"
        scrollbars={view === "calendar" ? "both" : "vertical"}
        title={title}
        subtitle={`${matches.length} card${matches.length === 1 ? "" : "s"}`}
        leading={icon}
        actions={
          <>
            {calendar ? (
              <SegmentedControl value={view} onValueChange={setView} aria-label="View">
                <SegmentedControlItem value="list" iconOnly aria-label="List view">
                  <ListIcon />
                </SegmentedControlItem>
                <SegmentedControlItem value="calendar" iconOnly aria-label="Calendar view">
                  <CalendarDays />
                </SegmentedControlItem>
              </SegmentedControl>
            ) : null}
            <ToolbarSearchButton value={query} onChange={setQuery} />
            {smartListId ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button iconOnly aria-label="Smart list actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem icon="slider.horizontal.3" onSelect={() => setEditOpen(true)}>
                    Edit Smart List…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    icon="trash"
                    color="red"
                    onSelect={() => setConfirmDelete(true)}
                  >
                    Delete Smart List
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      >
        {isPending ? (
          <div className="flex flex-col gap-2 px-4 pb-6">
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </div>
        ) : view === "calendar" ? (
          // The calendar is useful even when empty: it is where you look ahead.
          <div className="px-4 pb-6">
            <DueCalendar
              month={month}
              matches={matches}
              onMonthChange={setMonth}
              onOpenTask={setOpenTask}
              onToggleComplete={toggleComplete}
            />
          </div>
        ) : matches.length === 0 ? (
          <EmptyState
            placement="viewport"
            title="Nothing here"
            description={
              query.trim().length > 0
                ? `No cards in this list match “${query.trim()}”.`
                : "No cards match these conditions right now."
            }
          />
        ) : (
          <div className="px-4 pb-6">
            <List.Root items={matches} getItemKey={(match) => match.task.id}>
              {boards.map(({ board, cards }) => (
                <List.Section key={board.id}>
                  <List.SectionTitle>{board.name}</List.SectionTitle>
                  {cards.map((match) => (
                    <List.Item
                      key={match.task.id}
                      item={match}
                      onClick={() => setOpenTask(match.task.id)}
                    >
                      <List.ItemIcon>
                        <Checkbox
                          checked={match.task.completed}
                          onCheckedChange={(checked) => toggleComplete(match, checked === true)}
                          aria-label={`Mark ${match.task.title} complete`}
                        />
                      </List.ItemIcon>
                      <List.ItemContent>
                        <List.ItemTitle
                          className={cn(match.task.completed && "text-tertiary line-through")}
                        >
                          {match.task.title}
                        </List.ItemTitle>
                        <List.ItemDescription>
                          {match.task.parentId === null
                            ? match.column.name
                            : `${match.column.name} · Subtask`}
                        </List.ItemDescription>
                      </List.ItemContent>
                      <List.ItemAccessory>
                        <div className="flex items-center gap-1.5">
                          {resolveLabels(labels, match.task.labelIds).map((label) => (
                            <Badge key={label.id} color={label.color}>
                              {label.name}
                            </Badge>
                          ))}
                          {match.task.dueDate ? (
                            <Badge color={dueDateColor(match.task.dueDate)}>
                              <CalendarDays />
                              {formatDueDate(match.task.dueDate)}
                            </Badge>
                          ) : null}
                        </div>
                      </List.ItemAccessory>
                    </List.Item>
                  ))}
                </List.Section>
              ))}
            </List.Root>

            <Text variant="small" color="tertiary" className="px-1 pt-3">
              Cards are shown soonest first; open one to edit it, or check it off to move it to its
              board&rsquo;s Done column.
            </Text>
          </div>
        )}
      </ScrollArea>

      {openMatch ? (
        <TaskDetailDialog
          key={openMatch.task.id}
          boardId={openMatch.board.id}
          board={openMatch.board}
          labels={labels}
          column={openMatch.column}
          task={openMatch.task}
          onClose={() => setOpenTask(undefined)}
          onOpenTask={(taskId) => setOpenTask(taskId)}
          onMakeSubtask={() => setNesting({ board: openMatch.board, task: openMatch.task })}
        />
      ) : null}

      {nesting ? (
        <ParentPickerDialog
          key={nesting.task.id}
          board={nesting.board}
          task={nesting.task}
          onOpenChange={() => setNesting(null)}
          onSelect={(parentId) => {
            const target = nesting;
            write((current) => makeSubtask(current, target.board.id, target.task.id, parentId));
            setNesting(null);
          }}
        />
      ) : null}

      {workspace && smartListId && editOpen ? (
        <SmartListDialog
          workspace={workspace}
          open={editOpen}
          onOpenChange={setEditOpen}
          list={findSmartList(workspace, smartListId) ?? null}
          onSubmit={(values) => {
            write((current) =>
              updateSmartList(current, smartListId, (list) => ({ ...list, ...values })),
            );
            setEditOpen(false);
          }}
        />
      ) : null}

      <AlertDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${title}"?`}
        description="The smart list is removed. The cards it collected stay on their boards."
        confirmLabel="Delete Smart List"
        confirmVariant="destructive"
        onConfirm={() => {
          if (smartListId) write((current) => removeSmartList(current, smartListId));
          setConfirmDelete(false);
          void navigate({ to: "/" });
        }}
      />
    </div>
  );
}

/** A card in a list can live on any board, so locate it across the workspace. */
function findAnywhere(workspace: Workspace | undefined, taskId: string): CardMatch | null {
  if (!workspace) return null;
  for (const board of workspace.boards) {
    for (const column of board.columns) {
      const task = column.tasks.find((candidate) => candidate.id === taskId);
      if (task) return { board, column, task };
    }
  }
  return null;
}

/** Route component for the fixed filters: `/filters/$filterId`. */
export function FilterRouteView() {
  const { filterId } = useParams({ from: "/filters/$filterId" });
  const navigate = useNavigate();
  const filter = findBuiltInFilter(filterId);

  React.useEffect(() => {
    if (!filter) void navigate({ to: "/", replace: true });
  }, [filter, navigate]);

  if (!filter) return <div className="h-full" />;

  const Icon = filter.icon;
  return (
    <CardListView
      key={filter.id}
      title={filter.name}
      icon={<Icon className="size-4 shrink-0 text-secondary" />}
      criteria={filter.criteria}
      calendar={filter.id === "scheduled"}
    />
  );
}

/** Route component for saved smart lists: `/lists/$listId`. */
export function SmartListRouteView() {
  const { listId } = useParams({ from: "/lists/$listId" });
  const navigate = useNavigate();
  const { data: workspace, isPending } = useWorkspace();
  const list = workspace ? findSmartList(workspace, listId) : undefined;

  React.useEffect(() => {
    if (!isPending && workspace && !list) void navigate({ to: "/", replace: true });
  }, [isPending, workspace, list, navigate]);

  if (!list) return <div className="h-full" />;

  const Icon = SMART_LIST_ICON_COMPONENT[list.icon];
  return (
    <CardListView
      key={list.id}
      title={list.name}
      icon={<Icon className={`size-4 shrink-0 ${SMART_LIST_ICON_COLOR[list.color]}`} />}
      criteria={list.criteria}
      smartListId={list.id}
    />
  );
}
