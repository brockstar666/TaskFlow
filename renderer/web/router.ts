/**
 * Browser build only: stands in for "@tanstack/react-router" (see web/vite.config.mjs).
 *
 * The desktop window has no address bar, so `main/router.tsx` keeps navigation in memory.
 * A browser tab needs real URLs so reloads, links and Back keep the current board or card,
 * so the same call returns hash history here. Hash URLs also need no server-side fallback.
 * Every navigation is announced as NAVIGATED_EVENT, which lets the phone layout tuck the
 * sidebar away once a board or card has been picked (./components.tsx).
 */

import { createHashHistory } from "@tanstack/react-router";

export * from "@tanstack/react-router";

export const NAVIGATED_EVENT = "taskflow:navigated";

export function createMemoryHistory(): ReturnType<typeof createHashHistory> {
  const history = createHashHistory();
  history.subscribe(() => window.dispatchEvent(new Event(NAVIGATED_EVENT)));
  return history;
}
