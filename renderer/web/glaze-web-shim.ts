/**
 * Browser build only: stands in for the Glaze preload's `window.glazeAPI`.
 *
 * The renderer reaches its backend solely through `window.glazeAPI`, so the browser build
 * installs this object before anything else runs and the rest of the renderer works
 * unchanged on top of it:
 * - app IPC (`workspace:*`, `attachments:*`) becomes HTTP calls to web/server.mjs,
 * - the native date picker becomes a small in-page popover around a real date input,
 * - logging and tooltip plumbing get browser-safe equivalents.
 * Native menus are swapped for DOM menus at build time instead (see ./components.tsx).
 *
 * It implements only what TaskFlow and the SDK components it uses actually call.
 */

import type { Attachment } from "../lib/types";

type GlazeApi = Window["glazeAPI"];
type DatePickerOptions = Parameters<GlazeApi["dialog"]["showDatePicker"]>[0];
type DatePickerResult = Awaited<ReturnType<GlazeApi["dialog"]["showDatePicker"]>>;
type NativeThemeInfo = Awaited<ReturnType<GlazeApi["nativeTheme"]["getInfo"]>>;

const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;
const UNREACHABLE_MESSAGE =
  "Can't reach TaskFlow on the Mac. Check that the Mac is awake and connected to Tailscale.";

// ── HTTP ──────────────────────────────────────────────────────────────────────────────────

function apiUrl(path: string): string {
  return new URL(`api/${path}`, document.baseURI).toString();
}

async function request(path: string, init: Parameters<typeof fetch>[1] = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { credentials: "same-origin", ...init });
  } catch {
    throw new Error(UNREACHABLE_MESSAGE);
  }
  if (response.ok) return response;

  let message = `TaskFlow's web server answered ${response.status} ${response.statusText}`;
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.length > 0) message = body.error;
  } catch {
    // Not a JSON error body; keep the status line.
  }
  throw new Error(message);
}

function field(payload: unknown, key: string): unknown {
  return typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)[key]
    : undefined;
}

function requireString(payload: unknown, key: string): string {
  const value = field(payload, key);
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`\`${key}\` must be a non-empty string`);
  }
  return value;
}

// ── Workspace document ───────────────────────────────────────────────────────────────────

/** Fired after each board load: did it come from the Mac, or from the offline copy? */
export const CONNECTION_EVENT = "taskflow:connection";
export interface ConnectionDetail {
  offline: boolean;
}

function announceConnection(offline: boolean) {
  window.dispatchEvent(
    new CustomEvent<ConnectionDetail>(CONNECTION_EVENT, { detail: { offline } }),
  );
}

// The server refuses a save unless it names the version it was built on (see server.mjs).
let workspaceVersion: string | null = null;
let saveQueue: Promise<unknown> = Promise.resolve();

async function loadWorkspace(): Promise<unknown> {
  // Wait out pending saves so a reload can never hand back an older version than one we wrote.
  await saveQueue.catch(() => undefined);
  let response: Response;
  try {
    response = await request("workspace", { cache: "no-store" });
  } catch (error) {
    announceConnection(true);
    throw error;
  }
  // The service worker marks the last saved copy it serves when the Mac can't be reached.
  announceConnection(response.headers.get("x-taskflow-offline") === "1");
  workspaceVersion = response.headers.get("etag");
  return await response.json();
}

function saveWorkspace(next: unknown): Promise<unknown> {
  // One save at a time, so each names the version the previous one produced.
  const run = saveQueue
    .catch(() => undefined)
    .then(async () => {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (workspaceVersion) headers["if-match"] = workspaceVersion;
      const response = await request("workspace", {
        method: "PUT",
        headers,
        body: JSON.stringify(next),
      });
      workspaceVersion = response.headers.get("etag");
      return await response.json();
    });
  saveQueue = run;
  return run;
}

// ── Attachments ──────────────────────────────────────────────────────────────────────────

// Files dropped on a card arrive as File objects with no filesystem path. The renderer asks
// for paths through webUtils.getPathForFile, so hand out tokens and upload the files they
// stand for when `attachments:import` comes back with them.
const droppedFiles = new Map<string, File>();

function tokenForFile(file: File): string {
  const token = `web-file:${crypto.randomUUID()}`;
  droppedFiles.set(token, file);
  return token;
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

async function uploadFiles(taskId: string, files: File[]): Promise<Attachment[]> {
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `"${file.name}" is ${formatMegabytes(file.size)}, which exceeds the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} attachment limit`,
      );
    }
  }

  const created: Attachment[] = [];
  for (const file of files) {
    const response = await request(`attachments/task/${encodeURIComponent(taskId)}`, {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        "x-file-name": encodeURIComponent(file.name),
      },
      body: file,
    });
    created.push((await response.json()) as Attachment);
  }
  return created;
}

/** Must run inside the click that asked for it, or the browser blocks the file chooser. */
function chooseFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.hidden = true;
    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => finish(Array.from(input.files ?? [])), { once: true });
    input.addEventListener("cancel", () => finish([]), { once: true });
    document.body.append(input);
    input.click();
  });
}

function attachmentFileUrl(filePath: string): string {
  return apiUrl(`attachments/file?path=${encodeURIComponent(filePath)}`);
}

// ── IPC ──────────────────────────────────────────────────────────────────────────────────

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const payload = args[0];
  switch (channel) {
    case "workspace:load":
      return await loadWorkspace();

    case "workspace:save":
      return await saveWorkspace(payload);

    case "attachments:pick": {
      const taskId = requireString(payload, "taskId");
      // chooseFiles() runs before the first await, still inside the user's click.
      const files = await chooseFiles();
      return files.length === 0 ? [] : await uploadFiles(taskId, files);
    }

    case "attachments:import": {
      const taskId = requireString(payload, "taskId");
      const paths = field(payload, "paths");
      const tokens = Array.isArray(paths)
        ? paths.filter((p): p is string => typeof p === "string")
        : [];
      const files = tokens.flatMap((token) => {
        const file = droppedFiles.get(token);
        droppedFiles.delete(token);
        return file ? [file] : [];
      });
      if (files.length === 0) throw new Error("No readable files were provided");
      return await uploadFiles(taskId, files);
    }

    case "attachments:remove":
      await request(`attachments/file?path=${encodeURIComponent(requireString(payload, "path"))}`, {
        method: "DELETE",
      });
      return undefined;

    case "attachments:clearTask":
      await request(`attachments/task/${encodeURIComponent(requireString(payload, "taskId"))}`, {
        method: "DELETE",
      });
      return undefined;

    case "attachments:open":
      window.open(
        attachmentFileUrl(requireString(payload, "path")),
        "_blank",
        "noopener,noreferrer",
      );
      return undefined;

    case "attachments:reveal":
      throw new Error("Show in Finder is only available in the TaskFlow app on the Mac.");

    default:
      throw new Error(`"${channel}" isn't available in the browser version of TaskFlow.`);
  }
}

// ── Date picker ──────────────────────────────────────────────────────────────────────────

const DATE_INPUT_TYPE = { date: "date", time: "time", dateAndTime: "datetime-local" } as const;

/** The SDK emits `yyyy-MM-dd'T'HH:mm:ss` for date and time; the input may drop the seconds. */
function fromInputValue(mode: DatePickerOptions["mode"], value: string): string {
  return mode === "dateAndTime" && /T\d\d:\d\d$/.test(value) ? `${value}:00` : value;
}

/** A popover around a real date input: one tap opens the system date UI on iPhone. */
function showDatePicker(options: DatePickerOptions): Promise<DatePickerResult> {
  return new Promise((resolve) => {
    const panel = document.createElement("div");
    panel.className = "glaze-web-date-popover";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", options.mode === "time" ? "Choose a time" : "Choose a date");

    const input = document.createElement("input");
    input.type = DATE_INPUT_TYPE[options.mode] ?? "date";
    if (options.mode === "dateAndTime") input.step = "1";
    if (options.initialValue) input.value = options.initialValue;
    if (options.min) input.min = options.min;
    if (options.max) input.max = options.max;

    const actions = document.createElement("div");
    actions.className = "glaze-web-date-popover-actions";
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";
    const doneButton = document.createElement("button");
    doneButton.type = "button";
    doneButton.textContent = "Done";
    doneButton.dataset.primary = "";
    actions.append(cancelButton, doneButton);
    panel.append(input, actions);

    const close = (result: DatePickerResult) => {
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      panel.remove();
      resolve(result);
    };
    const commit = () =>
      close(
        input.value
          ? { canceled: false, value: fromInputValue(options.mode, input.value) }
          : { canceled: true },
      );
    const onOutsidePointer = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node)) close({ canceled: true });
    };

    cancelButton.addEventListener("click", () => close({ canceled: true }));
    doneButton.addEventListener("click", commit);
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close({ canceled: true });
      } else if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        commit();
      }
    });
    // Touch keyboards have no typing to interrupt: picking in the system UI is the answer.
    if (window.matchMedia("(pointer: coarse)").matches) {
      input.addEventListener("change", commit);
    }

    document.body.append(panel);
    const margin = 8;
    const below = options.y + (options.height ?? 0) + 6;
    const top =
      below + panel.offsetHeight + margin <= window.innerHeight
        ? below
        : Math.max(margin, options.y - panel.offsetHeight - 6);
    const left = Math.min(
      Math.max(margin, options.x),
      window.innerWidth - panel.offsetWidth - margin,
    );
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.max(margin, left)}px`;
    document.addEventListener("pointerdown", onOutsidePointer, true);

    input.focus();
    try {
      input.showPicker();
    } catch {
      // Not supported here, or not allowed outside a click: the visible input still works.
    }
  });
}

// ── Install ──────────────────────────────────────────────────────────────────────────────

const unsubscribe = () => {};
const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

const browserGlazeApi = {
  dialog: { showDatePicker },
  shell: { beep: () => {}, beepAsync: async () => {} },
  webUtils: { getPathForFile: tokenForFile },
  // The SDK's useTheme follows prefers-color-scheme itself and reads only the accent color here.
  nativeTheme: {
    getInfo: async (): Promise<NativeThemeInfo> => ({
      shouldUseDarkColors: darkScheme.matches,
      themeSource: "system",
    }),
    setThemeSource: async () => false,
    getShouldUseDarkColors: async () => darkScheme.matches,
    getThemeSource: async () => "system" as const,
  },
  // Native menus are replaced at build time, so nothing should reach this; say so if it does.
  Menu: {
    popup: async () => {
      console.warn("[TaskFlow web] A native menu was requested; it has no browser equivalent yet.");
      return {};
    },
    setApplicationMenu: async () => {},
  },
  glaze: {
    ipc: {
      invoke,
      send: (channel: string, ...args: unknown[]) => {
        invoke(channel, ...args).catch(() => undefined);
      },
      on: () => unsubscribe,
      once: () => unsubscribe,
      onNotification: () => unsubscribe,
      stream: async () => {
        throw new Error("Streaming IPC isn't available in the browser version of TaskFlow.");
      },
      cancelStream: () => {},
      isConnected: () => true,
      waitForReady: async () => {},
      disconnect: () => {},
    },
  },
};

// Deliberately partial: the rest of GlazeAPI (tray, windows, clipboard…) has no browser meaning.
window.glazeAPI = browserGlazeApi as unknown as GlazeApi;
document.documentElement.classList.add("is-browser");

// initLogging() replaces console.* and only then snapshots "the original" console, so outside
// Glaze's web view it snapshots its own wrappers and swallows every message. Seed the snapshot.
const consoleSnapshot = console as unknown as Record<string, unknown>;
consoleSnapshot.__glazeOriginalConsole__ ??= {
  log: console.log.bind(console),
  debug: console.debug.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

// SDK tooltips and HUDs open native child windows via window.open("about:blank?feature=…").
// In a browser that would spawn real popups; returning null makes them render nothing.
const openWindow = window.open.bind(window);
window.open = (url?: string | URL, target?: string, features?: string) => {
  const href = String(url ?? "");
  if (href.startsWith("about:blank") && /[?&]feature=/.test(href)) return null;
  return openWindow(url, target, features);
};
