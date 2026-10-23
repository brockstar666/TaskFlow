/**
 * Browser build only: stands in for "@tanstack/react-router" (see web/vite.config.mjs).
 *
 * The desktop window has no address bar, so `main/router.tsx` keeps navigation in memory.
 * A browser tab needs real URLs so reloads, links and Back keep the current board or card,
 * so the same call returns hash history here. Hash URLs also need no server-side fallback.
 */

export * from "@tanstack/react-router";
export { createHashHistory as createMemoryHistory } from "@tanstack/react-router";
