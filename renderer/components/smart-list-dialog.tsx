/**
 * Create or edit a smart list: a name, an icon and the criteria its cards have to
 * satisfy. The live match count is the fastest way to tell whether the conditions
 * say what the user meant.
 */

import * as React from "react";
import {
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldSet,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@glaze/core/components";

import {
  countMatches,
  DUE_FILTER_NAMES,
  DUE_FILTERS,
  emptyCriteria,
  PRIORITY_FILTER_NAMES,
  PRIORITY_FILTERS,
  SMART_LIST_ICON_COLOR,
  SMART_LIST_ICON_COMPONENT,
  SMART_LIST_ICON_NAMES,
  SMART_LIST_ICONS,
} from "../lib/filters";
import { LABEL_COLOR_NAMES, LABEL_COLORS, LABEL_MENU_COLOR } from "../lib/labels";
import type {
  DueFilter,
  FilterCriteria,
  LabelColor,
  Priority,
  SmartList,
  SmartListIcon,
  StatusFilter,
  Workspace,
} from "../lib/types";

interface SmartListDialogProps {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The list being edited, or null when creating a new one. */
  list: SmartList | null;
  onSubmit: (values: {
    name: string;
    icon: SmartListIcon;
    color: LabelColor;
    criteria: FilterCriteria;
  }) => void;
}

function toIcon(value: string): SmartListIcon {
  return (SMART_LIST_ICONS.find((icon) => icon === value) ?? "star") as SmartListIcon;
}

function toColor(value: string): LabelColor {
  return (LABEL_COLORS.find((color) => color === value) ?? "blue") as LabelColor;
}

function toDue(value: string): DueFilter {
  return (DUE_FILTERS.find((due) => due === value) ?? "any") as DueFilter;
}

function toStatus(value: string | string[]): StatusFilter {
  const single = Array.isArray(value) ? value[0] : value;
  return single === "open" || single === "completed" ? single : "any";
}

export function SmartListDialog({
  workspace,
  open,
  onOpenChange,
  list,
  onSubmit,
}: SmartListDialogProps) {
  const [name, setName] = React.useState(list?.name ?? "");
  const [icon, setIcon] = React.useState<SmartListIcon>(list?.icon ?? "star");
  const [color, setColor] = React.useState<LabelColor>(list?.color ?? "blue");
  const [criteria, setCriteria] = React.useState<FilterCriteria>(
    list?.criteria ?? { ...emptyCriteria(), status: "open" },
  );

  const Icon = SMART_LIST_ICON_COMPONENT[icon];
  const matches = countMatches(workspace, criteria);
  const trimmed = name.trim();

  const boardSummary =
    criteria.boardIds.length === 0
      ? "All boards"
      : criteria.boardIds.length === 1
        ? (workspace.boards.find((board) => board.id === criteria.boardIds[0])?.name ?? "1 board")
        : `${criteria.boardIds.length} boards`;

  const labelSummary =
    criteria.labelIds.length === 0
      ? "Any label"
      : criteria.labelIds.length === 1
        ? (workspace.labels.find((label) => label.id === criteria.labelIds[0])?.name ?? "1 label")
        : `${criteria.labelIds.length} labels`;

  function toggleBoard(boardId: string) {
    setCriteria((current) => ({
      ...current,
      boardIds: current.boardIds.includes(boardId)
        ? current.boardIds.filter((id) => id !== boardId)
        : [...current.boardIds, boardId],
    }));
  }

  function toggleLabel(labelId: string) {
    setCriteria((current) => ({
      ...current,
      labelIds: current.labelIds.includes(labelId)
        ? current.labelIds.filter((id) => id !== labelId)
        : [...current.labelIds, labelId],
    }));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="large"
      title={list ? "Edit Smart List" : "New Smart List"}
      description="A smart list collects cards from every board that match these conditions."
      confirmLabel={list ? "Save" : "Create List"}
      confirmDisabled={trimmed.length === 0}
      onConfirm={() => onSubmit({ name: trimmed, icon, color, criteria })}
    >
      <FieldSet>
        <Field label="Name">
          <Input
            autoFocus
            value={name}
            placeholder="Waiting for…"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>

        <Field label="Icon">
          <div className="flex items-center gap-2">
            <Icon className={`size-4 shrink-0 ${SMART_LIST_ICON_COLOR[color]}`} />
            <Select value={icon} onValueChange={(value) => setIcon(toIcon(value))}>
              <SelectTrigger size="small" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SMART_LIST_ICONS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {SMART_LIST_ICON_NAMES[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={color} onValueChange={(value) => setColor(toColor(value))}>
              <SelectTrigger size="small" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LABEL_COLORS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {LABEL_COLOR_NAMES[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </Field>

        <Field label="Boards">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="transparent" size="small">
                {boardSummary}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                icon="square.grid.2x2"
                onSelect={() => setCriteria((current) => ({ ...current, boardIds: [] }))}
              >
                All boards
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {/* Archived boards only appear when already chosen, so they can be unchosen. */}
              {workspace.boards
                .filter(
                  (board) => board.archivedAt === null || criteria.boardIds.includes(board.id),
                )
                .map((board) => (
                  <DropdownMenuCheckboxItem
                    key={board.id}
                    checked={criteria.boardIds.includes(board.id)}
                    onCheckedChange={() => toggleBoard(board.id)}
                  >
                    {board.archivedAt === null ? board.name : `${board.name} (Archived)`}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Field>

        <Field label="Labels">
          <DropdownMenu disabled={workspace.labels.length === 0}>
            <DropdownMenuTrigger asChild>
              <Button variant="transparent" size="small">
                {labelSummary}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                icon="tag"
                onSelect={() => setCriteria((current) => ({ ...current, labelIds: [] }))}
              >
                Any label
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {workspace.labels.map((label) => (
                <DropdownMenuCheckboxItem
                  key={label.id}
                  icon="circle.fill"
                  iconColor={LABEL_MENU_COLOR[label.color]}
                  checked={criteria.labelIds.includes(label.id)}
                  onCheckedChange={() => toggleLabel(label.id)}
                >
                  {label.name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Field>

        <Field label="Priority" description="Leave all off to match any priority.">
          <SegmentedControl
            type="multiple"
            size="small"
            value={criteria.priorities}
            onValueChange={(value) =>
              setCriteria((current) => ({
                ...current,
                priorities: (Array.isArray(value) ? value : [value]) as Priority[],
              }))
            }
          >
            {PRIORITY_FILTERS.map((priority) => (
              <SegmentedControlItem key={priority} value={priority}>
                {PRIORITY_FILTER_NAMES[priority]}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </Field>

        <Field label="Due date">
          <Select
            value={criteria.due}
            onValueChange={(value) => setCriteria((current) => ({ ...current, due: toDue(value) }))}
          >
            <SelectTrigger size="small" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DUE_FILTERS.map((due) => (
                <SelectItem key={due} value={due}>
                  {DUE_FILTER_NAMES[due]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Status">
          <SegmentedControl
            size="small"
            value={criteria.status}
            onValueChange={(value) =>
              setCriteria((current) => ({ ...current, status: toStatus(value) }))
            }
          >
            <SegmentedControlItem value="open">Open</SegmentedControlItem>
            <SegmentedControlItem value="completed">Completed</SegmentedControlItem>
            <SegmentedControlItem value="any">All</SegmentedControlItem>
          </SegmentedControl>
        </Field>

        <Field label="Contains" description="Matched against card titles, notes and label names.">
          <Input
            value={criteria.text}
            placeholder="Any text"
            onChange={(event) =>
              setCriteria((current) => ({ ...current, text: event.target.value }))
            }
          />
        </Field>

        <Text variant="small" color="tertiary" className="tabular-nums">
          Matches {matches} card{matches === 1 ? "" : "s"} right now.
        </Text>
      </FieldSet>
    </Dialog>
  );
}
