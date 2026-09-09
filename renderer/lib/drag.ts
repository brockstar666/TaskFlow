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

export function hasFilePayload(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes("Files");
}
