import * as React from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button, EmptyState, Toolbar, ToolbarContent, ToolbarTitle } from "@glaze/core/components";

import { NamePromptDialog } from "../components/name-prompt-dialog";
import { useWorkspace, useWorkspaceWriter } from "../lib/workspace-hooks";
import { activeBoards, createBoard } from "../lib/workspace-ops";

/**
 * Landing route: hands off to the first board, or offers to create one when the
 * workspace is empty.
 */
export function BoardIndexView() {
  const navigate = useNavigate();
  const { data: workspace, isPending } = useWorkspace();
  const write = useWorkspaceWriter();
  const [createOpen, setCreateOpen] = React.useState(false);

  const firstBoardId = workspace ? activeBoards(workspace)[0]?.id : undefined;
  const hasArchived = workspace?.boards.some((board) => board.archivedAt !== null) ?? false;

  React.useEffect(() => {
    if (!firstBoardId) return;
    void navigate({
      to: "/boards/$boardId",
      params: { boardId: firstBoardId },
      search: {},
      replace: true,
    });
  }, [firstBoardId, navigate]);

  return (
    <div className="relative h-full">
      <Toolbar>
        <ToolbarContent>
          <ToolbarTitle>Boards</ToolbarTitle>
        </ToolbarContent>
      </Toolbar>

      {isPending ? (
        <div className="flex items-start gap-3 px-4 pt-16">
          <div className="h-40 w-72 shrink-0 rounded-panel bg-well" />
          <div className="h-40 w-72 shrink-0 rounded-panel bg-well" />
        </div>
      ) : null}

      {!isPending && !firstBoardId ? (
        <EmptyState
          title={hasArchived ? "No active boards" : "No boards yet"}
          description={
            hasArchived
              ? "Every board is archived. Restore one from Archived Boards in the sidebar, or create a new one."
              : "Create a board to start organizing tasks into columns."
          }
          actions={<Button onClick={() => setCreateOpen(true)}>New Board</Button>}
        />
      ) : null}

      <NamePromptDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New Board"
        label="Board name"
        placeholder="Work"
        confirmLabel="Create Board"
        onSubmit={(name) => {
          const board = createBoard(name);
          write((current) => ({ ...current, boards: [...current.boards, board] }));
          void navigate({
            to: "/boards/$boardId",
            params: { boardId: board.id },
            search: {},
          });
        }}
      />
    </div>
  );
}
