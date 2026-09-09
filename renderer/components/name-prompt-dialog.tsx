import * as React from "react";
import { Dialog, Field, Input } from "@glaze/core/components";

interface NamePromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  confirmLabel: string;
  placeholder?: string;
  initialValue?: string;
  onSubmit: (value: string) => void;
}

/** Shared single-field dialog used for creating and renaming boards and columns. */
export function NamePromptDialog({
  open,
  onOpenChange,
  title,
  label,
  confirmLabel,
  placeholder,
  initialValue,
  onSubmit,
}: NamePromptDialogProps) {
  const [value, setValue] = React.useState(initialValue ?? "");

  // Reset the draft whenever the dialog reopens, possibly for a different target.
  React.useEffect(() => {
    if (open) setValue(initialValue ?? "");
  }, [open, initialValue]);

  const trimmed = value.trim();

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="small"
      title={title}
      confirmLabel={confirmLabel}
      confirmDisabled={trimmed.length === 0}
      onConfirm={() => {
        onSubmit(trimmed);
      }}
    >
      <Field label={label} orientation="vertical">
        <Input
          autoFocus
          value={value}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || trimmed.length === 0) return;
            event.preventDefault();
            onSubmit(trimmed);
            onOpenChange(false);
          }}
        />
      </Field>
    </Dialog>
  );
}
