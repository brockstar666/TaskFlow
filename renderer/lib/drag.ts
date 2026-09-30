/**
 * Drag payload contract for moving cards inside the app.
 *
 * A private MIME type lets columns tell an internal card drag apart from a Finder
 * file drop during `dragover`, where `getData()` is not yet readable.
 */

export const TASK_MIME = "application/x-taskflow-task";

/**
 * What is being dragged right now, so a card can decide whether it may take it as
 * a subtask before the payload itself is readable.
 */
export interface TaskDragState {
  taskId: string;
  parentId: string | null;
  hasSubtasks: boolean;
}

export function hasTaskPayload(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes(TASK_MIME);
}

/**
 * Whether the pointer is over the middle of a card, the only part that nests a
 * dropped card under it. The top and bottom edges fall through to the column, so a
 * card can always be placed above or below another — even the only one there.
 */
export function isOverNestZone(event: { clientY: number; currentTarget: Element }): boolean {
  const rect = event.currentTarget.getBoundingClientRect();
  const edge = Math.min(rect.height * 0.3, 18);
  return event.clientY > rect.top + edge && event.clientY < rect.bottom - edge;
}

export function hasFilePayload(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes("Files");
}
