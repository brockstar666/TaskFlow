/**
 * Thin typed wrapper over the app-owned IPC bridge.
 */

export async function invoke<TResult>(channel: string, payload?: unknown): Promise<TResult> {
  const ipc = window.glazeAPI?.glaze?.ipc;
  if (!ipc) {
    throw new Error("The Glaze IPC bridge is not available in this window");
  }
  return payload === undefined
    ? await ipc.invoke<TResult>(channel)
    : await ipc.invoke<TResult>(channel, payload);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
