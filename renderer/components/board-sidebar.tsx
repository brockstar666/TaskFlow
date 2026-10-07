import * as React from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Archive, LayoutGrid, Plus } from "lucide-react";
import {
  AlertDialog,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Sidebar,
  SidebarFooter,
  SidebarList,
  SidebarListGroup,
  SidebarListItem,
  Text,
} from "@glaze/core/components";

import { NamePromptDialog } from "./name-prompt-dialog";
import { SmartListDialog } from "./smart-list-dialog";
import {
  addSmartList,
  BUILT_IN_FILTERS,
  countMatches,
  createSmartList,
  removeSmartList,
  SMART_LIST_ICON_COLOR,
  SMART_LIST_ICON_COMPONENT,
  updateSmartList,
} from "../lib/filters";
import type { Board, SmartList } from "../lib/types";
import { clearTaskAttachments, useWorkspace, useWorkspaceWriter } from "../lib/workspace-hooks";
import {
  archiveBoard,
  collectTaskIds,
  createBoard,
  mapBoard,
  removeBoard,
  restoreBoard,
} from "../lib/workspace-ops";

const BOARD_PATH_PREFIX = "/boards/";
const FILTER_PATH_PREFIX = "/filters/";
const LIST_PATH_PREFIX = "/lists/";

function openTaskCount(board: Board): number {
  return board.columns.reduce(
    (total, column) =>
      total + column.tasks.filter((task) => !task.completed && task.archivedAt === null).length,
    0,
  );
}

function segmentAfter(pathname: string, prefix: string): string | undefined {
  return pathname.startsWith(prefix)
    ? decodeURIComponent(pathname.slice(prefix.length))
    : undefined;
}

export function BoardSidebar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data: workspace } = useWorkspace();
  const write = useWorkspaceWriter();

  const [search, setSearch] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [renameTarget, setRenameTarget] = React.useState<Board | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Board | null>(null);
  const [listDialogOpen, setListDialogOpen] = React.useState(false);
  const [editingList, setEditingList] = React.useState<SmartList | null>(null);
  const [deleteListTarget, setDeleteListTarget] = React.useState<SmartList | null>(null);

  const activeBoardId = segmentAfter(pathname, BOARD_PATH_PREFIX);
  const activeFilterId = segmentAfter(pathname, FILTER_PATH_PREFIX);
  const activeListId = segmentAfter(pathname, LIST_PATH_PREFIX);

  const boards = workspace?.boards ?? [];
  const smartLists = workspace?.smartLists ?? [];
  const needle = search.trim().toLowerCase();
  const searching = needle.length > 0;

  const matchesName = React.useCallback(
    (name: string) => !searching || name.toLowerCase().includes(needle),
    [needle, searching],
  );

  const visibleFilters = BUILT_IN_FILTERS.filter((filter) => matchesName(filter.name));
  const visibleLists = smartLists.filter((list) => matchesName(list.name));
  const liveBoards = boards.filter((board) => board.archivedAt === null);
  const archivedBoards = boards.filter((board) => board.archivedAt !== null);
  const visibleBoards = liveBoards.filter((board) => matchesName(board.name));
  const visibleArchived = archivedBoards.filter((board) => matchesName(board.name));
  const nothingMatches =
    searching &&
    visibleFilters.length === 0 &&
    visibleLists.length === 0 &&
    visibleBoards.length === 0 &&
    visibleArchived.length === 0;

  const openTotal = liveBoards.reduce((total, board) => total + openTaskCount(board), 0);

  function openBoard(boardId: string) {
    void navigate({ to: "/boards/$boardId", params: { boardId }, search: {} });
  }

  function handleCreate(name: string) {
    const board = createBoard(name);
    write((current) => ({ ...current, boards: [...current.boards, board] }));
    openBoard(board.id);
  }

  function handleArchive(board: Board) {
    write((current) => archiveBoard(current, board.id));
    // The board leaves the list, so move on to the next one.
    if (activeBoardId === board.id) void navigate({ to: "/" });
  }

  async function handleDelete(board: Board) {
    await Promise.all(
      collectTaskIds(board).map((taskId) => clearTaskAttachments(taskId).catch(() => undefined)),
    );
    write((current) => removeBoard(current, board.id));
    if (activeBoardId === board.id) {
      void navigate({ to: "/" });
    }
  }

  return (
    <Sidebar
      searchable
      searchPlaceholder="Search lists and boards"
      searchValue={search}
      onSearchChange={setSearch}
      actions={
        <Button iconOnly aria-label="New board" onClick={() => setCreateOpen(true)}>
          <Plus />
        </Button>
      }
      footer={
        <SidebarFooter>
          <Text variant="small" color="tertiary" className="tabular-nums">
            {openTotal} open {openTotal === 1 ? "task" : "tasks"}
          </Text>
        </SidebarFooter>
      }
    >
      <SidebarList>
        {visibleFilters.length > 0 ? (
          <SidebarListGroup collapsible defaultOpen title="Filters" forceOpen={searching}>
            {visibleFilters.map((filter) => {
              const Icon = filter.icon;
              return (
                <SidebarListItem
                  key={filter.id}
                  selected={filter.id === activeFilterId}
                  onClick={() =>
                    void navigate({
                      to: "/filters/$filterId",
                      params: { filterId: filter.id },
                      search: {},
                    })
                  }
                  icon={<Icon />}
                  title={filter.name}
                  accessory={workspace ? countMatches(workspace, filter.criteria) : 0}
                />
              );
            })}
          </SidebarListGroup>
        ) : null}

        {visibleLists.length > 0 || !searching ? (
          <SidebarListGroup
            collapsible
            defaultOpen
            title="Smart Lists"
            forceOpen={searching}
            actions={
              <Button
                iconOnly
                aria-label="New smart list"
                onClick={() => {
                  setEditingList(null);
                  setListDialogOpen(true);
                }}
              >
                <Plus />
              </Button>
            }
          >
            {visibleLists.map((list) => {
              const Icon = SMART_LIST_ICON_COMPONENT[list.icon];
              return (
                <ContextMenu key={list.id}>
                  <ContextMenuTrigger asChild>
                    <SidebarListItem
                      selected={list.id === activeListId}
                      onClick={() =>
                        void navigate({
                          to: "/lists/$listId",
                          params: { listId: list.id },
                          search: {},
                        })
                      }
                      icon={<Icon className={SMART_LIST_ICON_COLOR[list.color]} />}
                      title={list.name}
                      accessory={workspace ? countMatches(workspace, list.criteria) : 0}
                    />
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem
                      icon="slider.horizontal.3"
                      onSelect={() => {
                        setEditingList(list);
                        setListDialogOpen(true);
                      }}
                    >
                      Edit Smart List…
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      icon="trash"
                      color="red"
                      onSelect={() => setDeleteListTarget(list)}
                    >
                      Delete Smart List
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}

            {visibleLists.length === 0 ? (
              <div className="px-2 py-1.5">
                <Text variant="small" color="tertiary">
                  Save a filter as a list to see it here.
                </Text>
              </div>
            ) : null}
          </SidebarListGroup>
        ) : null}

        {visibleBoards.length > 0 ? (
          <SidebarListGroup collapsible defaultOpen title="Boards" forceOpen={searching}>
            {visibleBoards.map((board) => (
              <ContextMenu key={board.id}>
                <ContextMenuTrigger asChild>
                  <SidebarListItem
                    selected={board.id === activeBoardId}
                    onClick={() => openBoard(board.id)}
                    icon={<LayoutGrid />}
                    title={board.name}
                    accessory={openTaskCount(board)}
                  />
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem icon="pencil" onSelect={() => setRenameTarget(board)}>
                    Rename Board
                  </ContextMenuItem>
                  <ContextMenuItem icon="archivebox" onSelect={() => handleArchive(board)}>
                    Archive Board
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem icon="trash" color="red" onSelect={() => setDeleteTarget(board)}>
                    Delete Board
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ))}
          </SidebarListGroup>
        ) : null}

        {visibleArchived.length > 0 ? (
          <SidebarListGroup
            collapsible
            defaultOpen={false}
            title="Archived Boards"
            forceOpen={searching}
          >
            {visibleArchived.map((board) => (
              <ContextMenu key={board.id}>
                <ContextMenuTrigger asChild>
                  <SidebarListItem
                    selected={board.id === activeBoardId}
                    onClick={() => openBoard(board.id)}
                    icon={<Archive />}
                    title={board.name}
                  />
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem
                    icon="arrow.uturn.backward"
                    onSelect={() => write((current) => restoreBoard(current, board.id))}
                  >
                    Restore Board
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem icon="trash" color="red" onSelect={() => setDeleteTarget(board)}>
                    Delete Board
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ))}
          </SidebarListGroup>
        ) : null}

        {nothingMatches ? (
          <div className="px-2 py-3">
            <Text variant="small" color="tertiary">
              Nothing matches “{search.trim()}”.
            </Text>
          </div>
        ) : null}
      </SidebarList>

      <NamePromptDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New Board"
        label="Board name"
        placeholder="Work"
        confirmLabel="Create Board"
        onSubmit={handleCreate}
      />

      <NamePromptDialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        title="Rename Board"
        label="Board name"
        confirmLabel="Rename"
        initialValue={renameTarget?.name}
        onSubmit={(name) => {
          const target = renameTarget;
          if (!target) return;
          write((current) => mapBoard(current, target.id, (board) => ({ ...board, name })));
          setRenameTarget(null);
        }}
      />

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete "${deleteTarget.name}"?` : "Delete board?"}
        description="The board and every card on it, including comments and attached files, will be permanently deleted."
        confirmLabel="Delete Board"
        confirmVariant="destructive"
        onConfirm={async () => {
          if (deleteTarget) await handleDelete(deleteTarget);
          setDeleteTarget(null);
        }}
      />

      {workspace && listDialogOpen ? (
        <SmartListDialog
          key={editingList?.id ?? "new"}
          workspace={workspace}
          open={listDialogOpen}
          onOpenChange={(open) => {
            setListDialogOpen(open);
            if (!open) setEditingList(null);
          }}
          list={editingList}
          onSubmit={(values) => {
            const target = editingList;
            if (target) {
              write((current) =>
                updateSmartList(current, target.id, (list) => ({ ...list, ...values })),
              );
            } else {
              const created = createSmartList(
                values.name,
                values.icon,
                values.color,
                values.criteria,
              );
              write((current) => addSmartList(current, created));
              void navigate({ to: "/lists/$listId", params: { listId: created.id }, search: {} });
            }
            setListDialogOpen(false);
            setEditingList(null);
          }}
        />
      ) : null}

      <AlertDialog
        open={deleteListTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteListTarget(null);
        }}
        title={deleteListTarget ? `Delete "${deleteListTarget.name}"?` : "Delete smart list?"}
        description="The smart list is removed. The cards it collected stay on their boards."
        confirmLabel="Delete Smart List"
        confirmVariant="destructive"
        onConfirm={() => {
          const target = deleteListTarget;
          if (!target) return;
          write((current) => removeSmartList(current, target.id));
          if (activeListId === target.id) void navigate({ to: "/" });
          setDeleteListTarget(null);
        }}
      />
    </Sidebar>
  );
}
