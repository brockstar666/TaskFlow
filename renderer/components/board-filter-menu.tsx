/**
 * The board toolbar's filter menu: the same `FilterCriteria` a smart list uses,
 * minus the board scope, applied to the columns of the board being viewed.
 *
 * Native menus close on every selection, so each submenu sets one condition at a
 * time rather than trying to be a form.
 */

import { ListFilter } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
} from "@glaze/core/components";

import {
  countConditions,
  DUE_FILTER_NAMES,
  DUE_FILTERS,
  emptyCriteria,
  isCriteriaActive,
  PRIORITY_FILTER_NAMES,
  PRIORITY_FILTERS,
} from "../lib/filters";
import { LABEL_MENU_COLOR } from "../lib/labels";
import type { FilterCriteria, Label } from "../lib/types";

interface BoardFilterMenuProps {
  labels: Label[];
  criteria: FilterCriteria;
  onChange: (criteria: FilterCriteria) => void;
}

export function BoardFilterMenu({ labels, criteria, onChange }: BoardFilterMenuProps) {
  const active = isCriteriaActive(criteria);
  const conditions = countConditions(criteria);

  function toggleLabel(labelId: string) {
    onChange({
      ...criteria,
      labelIds: criteria.labelIds.includes(labelId)
        ? criteria.labelIds.filter((id) => id !== labelId)
        : [...criteria.labelIds, labelId],
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-label={active ? `Filter cards (${conditions} active)` : "Filter cards"}>
          <ListFilter />
          {active ? <span className="tabular-nums">{conditions}</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuSub label="Due Date" icon="calendar">
          {DUE_FILTERS.map((due) => (
            <DropdownMenuCheckboxItem
              key={due}
              checked={criteria.due === due}
              onCheckedChange={() => onChange({ ...criteria, due })}
            >
              {DUE_FILTER_NAMES[due]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuSub>

        <DropdownMenuSub label="Priority" icon="flag">
          {PRIORITY_FILTERS.map((priority) => (
            <DropdownMenuCheckboxItem
              key={priority}
              checked={criteria.priorities.includes(priority)}
              onCheckedChange={(checked) =>
                onChange({
                  ...criteria,
                  priorities: checked
                    ? [...criteria.priorities, priority]
                    : criteria.priorities.filter((value) => value !== priority),
                })
              }
            >
              {PRIORITY_FILTER_NAMES[priority]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuSub>

        <DropdownMenuSub label="Labels" icon="tag" disabled={labels.length === 0}>
          {labels.map((label) => (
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
        </DropdownMenuSub>

        <DropdownMenuSub label="Status" icon="checkmark.circle">
          <DropdownMenuCheckboxItem
            checked={criteria.status === "any"}
            onCheckedChange={() => onChange({ ...criteria, status: "any" })}
          >
            All cards
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={criteria.status === "open"}
            onCheckedChange={() => onChange({ ...criteria, status: "open" })}
          >
            Open only
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={criteria.status === "completed"}
            onCheckedChange={() => onChange({ ...criteria, status: "completed" })}
          >
            Completed only
          </DropdownMenuCheckboxItem>
        </DropdownMenuSub>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          icon="xmark.circle"
          disabled={!active}
          onSelect={() => onChange(emptyCriteria())}
        >
          Clear Filters
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
