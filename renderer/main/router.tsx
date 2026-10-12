import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";
import { ErrorBoundaryView } from "@glaze/core/components";

import { isMonthKey } from "../lib/format";
import { BoardIndexView } from "./board-index-view";
import { BoardView } from "./board-view";
import { FilterRouteView, SmartListRouteView } from "./card-list-view";
import { RootView } from "./root-view";

const rootRoute = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  component: RootView,
  errorComponent: ErrorBoundaryView,
  notFoundComponent: () => {
    return (
      <div className="flex flex-col items-center justify-center h-screen">
        <div className="drag-region fixed top-0 left-0 right-0 h-13" />
        <p className="text-secondary">Route not found</p>
      </div>
    );
  },
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: BoardIndexView,
  staticData: {
    title: "Boards",
  },
});

/** The open card is URL state so it survives navigation and reloads. */
export interface BoardSearch {
  task?: string;
}

const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/boards/$boardId",
  component: BoardView,
  validateSearch: (search: Record<string, unknown>): BoardSearch => ({
    task: typeof search.task === "string" && search.task.length > 0 ? search.task : undefined,
  }),
  staticData: {
    title: "Board",
  },
});

/** A filter can also be shown as a month calendar; the month is `yyyy-MM`. */
export interface FilterSearch extends BoardSearch {
  view?: "calendar";
  month?: string;
}

/** Fixed filters (`all`, `late`, `today`, `scheduled`) and saved smart lists. */
const filterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/filters/$filterId",
  component: FilterRouteView,
  validateSearch: (search: Record<string, unknown>): FilterSearch => ({
    task: typeof search.task === "string" && search.task.length > 0 ? search.task : undefined,
    view: search.view === "calendar" ? "calendar" : undefined,
    month: isMonthKey(search.month) ? search.month : undefined,
  }),
  staticData: {
    title: "Filter",
  },
});

const smartListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lists/$listId",
  component: SmartListRouteView,
  validateSearch: (search: Record<string, unknown>): BoardSearch => ({
    task: typeof search.task === "string" && search.task.length > 0 ? search.task : undefined,
  }),
  staticData: {
    title: "Smart List",
  },
});

const routeTree = rootRoute.addChildren([indexRoute, boardRoute, filterRoute, smartListRoute]);

const queryClient = new QueryClient();

const router = createRouter({
  routeTree,
  history: createMemoryHistory(),
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
  context: {
    queryClient,
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  interface StaticDataRouteOption {
    title?: string;
    component?: any;
  }
}

export { router, queryClient };
