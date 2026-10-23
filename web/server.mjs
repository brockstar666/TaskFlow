#!/usr/bin/env node
// web/server.mjs — serves TaskFlow's browser build (web/dist) and the data API it talks to.
//
// Runs as a standalone Node process on the Mac (launchd keeps it up) and reads/writes the
// same workspace.json and attachments folder as the desktop app and the MCP server, so all
// three always see the same boards. It listens on loopback only; `tailscale serve` is the
// one way in from the phone, and requests that arrive through it must carry an allowed
// Tailscale login.
//
// Saves are whole-document like the desktop app's, but optimistic: every PUT names the
// version (ETag) it was built on, and is refused if the file changed since, so a phone
// that missed an edit made on the Mac or by Claude cannot silently undo it.
import { Buffer } from "node:buffer";
import console from "node:console";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers";
import { fileURLToPath, URL } from "node:url";

import { resolveDataDir } from "../mcp/glaze-data.mjs";
import { normalizeWorkspace } from "../main/services/workspace-types.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.TASKFLOW_WEB_PORT ?? 7410);
const DIST_DIR = path.resolve(
  process.env.TASKFLOW_WEB_DIST ?? fileURLToPath(new URL("./dist", import.meta.url)),
);
const DATA_DIR = process.env.TASKFLOW_DATA_DIR ?? resolveDataDir();
const WORKSPACE_FILE = path.join(DATA_DIR, "workspace.json");
const ATTACHMENTS_ROOT = path.join(DATA_DIR, "attachments");
const ALLOWED_LOGINS = new Set(
  (process.env.TASKFLOW_WEB_ALLOWED_LOGINS ?? "")
    .split(",")
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean),
);

const MAX_WORKSPACE_BYTES = 20 * 1024 * 1024;
// Same cap and naming rules as main/services/attachment-service.ts and the MCP server.
const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;
const UNSAFE_NAME_CHARS = new Set(["/", "\\", ":"]);
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

const CONFLICT_MESSAGE =
  "TaskFlow was changed elsewhere (on the Mac or by Claude) after this page loaded it. The latest version has been reloaded; please redo your last change.";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

// Attachments whose type could run script on this origin are always downloaded, never shown.
const INLINE_ATTACHMENT_TYPES = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".heic",
  ".pdf",
  ".txt",
  ".md",
  ".csv",
  ".mp4",
  ".mov",
]);

const APP_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

/** A failure reported to the client with a status code instead of a stack trace. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function log(message) {
  console.log(`${new Date().toISOString()} ${message}`);
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-cache",
    ...headers,
  });
  res.end(payload);
}

function etagOf(bytes) {
  return `"sha256-${createHash("sha256").update(bytes).digest("hex")}"`;
}

function isFileNotFound(error) {
  return error instanceof Error && error.code === "ENOENT";
}

// ── Access control ────────────────────────────────────────────────────────────────────────

/**
 * Requests from `tailscale serve` arrive on loopback like local ones, but carry proxy and
 * identity headers. Those must name an allowed login; plain local requests are let through
 * (anything on this Mac can already read the data files directly).
 */
function authorize(req) {
  const proxied =
    req.headers["x-forwarded-for"] !== undefined ||
    Object.keys(req.headers).some((name) => name.startsWith("tailscale-"));
  if (!proxied) return;

  const login = String(req.headers["tailscale-user-login"] ?? "").toLowerCase();
  if (!login || !ALLOWED_LOGINS.has(login)) {
    throw new HttpError(403, "This Tailscale login is not allowed to use TaskFlow.");
  }
}

/** Browsers send Origin on writes; refuse any that come from another site. */
function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return;
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Malformed Origin header.");
  }
  if (originHost !== req.headers.host) {
    throw new HttpError(403, "Cross-site requests are not allowed.");
  }
}

// ── Request bodies ────────────────────────────────────────────────────────────────────────

async function readBody(req, limit) {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "Request body is too large.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req, limit) {
  const type = String(req.headers["content-type"] ?? "");
  if (!type.startsWith("application/json")) {
    throw new HttpError(415, "Expected a JSON body.");
  }
  try {
    return JSON.parse((await readBody(req, limit)).toString("utf-8"));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "The request body is not valid JSON.");
  }
}

// ── Workspace document ───────────────────────────────────────────────────────────────────

let writeQueue = Promise.resolve();

/** Run `task` after every earlier write, so overlapping PUTs cannot interleave. */
function enqueueWrite(task) {
  const run = writeQueue.catch(() => undefined).then(task);
  writeQueue = run;
  return run;
}

async function readWorkspaceFile() {
  try {
    return await fs.readFile(WORKSPACE_FILE);
  } catch (error) {
    if (isFileNotFound(error)) {
      throw new HttpError(503, "TaskFlow has no data yet. Open TaskFlow on the Mac once, then reload.");
    }
    throw error;
  }
}

async function getWorkspace(res) {
  const bytes = await readWorkspaceFile();
  const workspace = normalizeWorkspace(JSON.parse(bytes.toString("utf-8")));
  sendJson(res, 200, workspace, { etag: etagOf(bytes) });
}

async function putWorkspace(req, res) {
  const expected = req.headers["if-match"];
  if (!expected) throw new HttpError(428, "Saves must name the version they were based on (If-Match).");

  const body = await readJsonBody(req, MAX_WORKSPACE_BYTES);
  if (typeof body !== "object" || body === null || !Array.isArray(body.boards)) {
    throw new HttpError(400, "Expected a TaskFlow workspace with a boards list.");
  }

  await enqueueWrite(async () => {
    const current = await readWorkspaceFile();
    if (etagOf(current) !== expected) throw new HttpError(409, CONFLICT_MESSAGE);

    const normalized = normalizeWorkspace(body);
    const bytes = Buffer.from(`${JSON.stringify(normalized, null, 2)}\n`, "utf-8");
    const tempPath = `${WORKSPACE_FILE}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tempPath, bytes);
      await fs.rename(tempPath, WORKSPACE_FILE);
    } finally {
      await fs.rm(tempPath, { force: true });
    }
    sendJson(res, 200, normalized, { etag: etagOf(bytes) });
  });
}

// ── Attachments ──────────────────────────────────────────────────────────────────────────

function sanitizeFileName(name) {
  const cleaned = Array.from(name)
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || UNSAFE_NAME_CHARS.has(character) ? "-" : character;
    })
    .join("")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "attachment";
}

function requireTaskId(taskId) {
  if (!SAFE_ID.test(taskId) || taskId === "." || taskId === "..") {
    throw new HttpError(400, "Invalid card id.");
  }
  return taskId;
}

/** Reject any path that is not inside the attachments root (mirrors attachment-service.ts). */
function assertManagedPath(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.includes("\0")) {
    throw new HttpError(400, "Missing attachment path.");
  }
  const resolved = path.resolve(candidate);
  if (resolved !== ATTACHMENTS_ROOT && !resolved.startsWith(ATTACHMENTS_ROOT + path.sep)) {
    throw new HttpError(403, "Refusing to touch a file outside the TaskFlow attachments folder.");
  }
  return resolved;
}

function formatMegabytes(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

async function uploadAttachment(req, res, taskId) {
  const rawName = String(req.headers["x-file-name"] ?? "");
  let decodedName;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    throw new HttpError(400, "Malformed file name.");
  }
  const name = sanitizeFileName(decodedName);
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > MAX_ATTACHMENT_BYTES) {
    throw new HttpError(
      413,
      `"${name}" is ${formatMegabytes(declared)}, which exceeds the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} attachment limit.`,
    );
  }

  const directory = path.join(ATTACHMENTS_ROOT, requireTaskId(taskId));
  await fs.mkdir(directory, { recursive: true });
  const id = randomUUID();
  const destination = path.join(directory, `${id}__${name}`);

  let size = 0;
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_ATTACHMENT_BYTES) {
        callback(
          new HttpError(
            413,
            `"${name}" exceeds the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} attachment limit.`,
          ),
        );
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(req, counter, createWriteStream(destination, { flags: "wx" }));
  } catch (error) {
    await fs.rm(destination, { force: true });
    throw error;
  }

  sendJson(res, 201, {
    id,
    name,
    path: destination,
    size,
    addedAt: new Date().toISOString(),
  });
}

async function sendAttachment(res, requestedPath) {
  const filePath = assertManagedPath(requestedPath);
  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch (error) {
    if (isFileNotFound(error)) throw new HttpError(404, "That attachment no longer exists.");
    throw error;
  }
  if (!stats.isFile()) throw new HttpError(404, "That attachment no longer exists.");

  const extension = path.extname(filePath).toLowerCase();
  const inline = INLINE_ATTACHMENT_TYPES.has(extension);
  // Stored as "<id>__<name>"; offer the original name.
  const downloadName = path.basename(filePath).replace(/^[^_]+__/, "");
  res.writeHead(200, {
    "content-type": inline ? MIME_TYPES[extension] : "application/octet-stream",
    "content-length": stats.size,
    "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
    "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
    "cache-control": "private, max-age=3600",
  });
  await pipeline(createReadStream(filePath), res);
}

async function removeAttachment(res, requestedPath) {
  await fs.rm(assertManagedPath(requestedPath), { force: true });
  res.writeHead(204).end();
}

async function clearTaskAttachments(res, taskId) {
  const directory = assertManagedPath(path.join(ATTACHMENTS_ROOT, requireTaskId(taskId)));
  await fs.rm(directory, { force: true, recursive: true });
  res.writeHead(204).end();
}

// ── Static files ─────────────────────────────────────────────────────────────────────────

async function sendStatic(res, pathname) {
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "Malformed path.");
  }
  if (relative.endsWith("/")) relative += "index.html";
  const filePath = path.resolve(DIST_DIR, `.${relative}`);
  if (!filePath.startsWith(DIST_DIR + path.sep)) throw new HttpError(404, "Not found.");

  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch (error) {
    if (isFileNotFound(error)) throw new HttpError(404, "Not found.");
    throw error;
  }
  if (!stats.isFile()) throw new HttpError(404, "Not found.");

  const extension = path.extname(filePath).toLowerCase();
  // Vite content-hashes everything under assets/; the shell, manifest and worker must revalidate.
  const hashed = relative.startsWith("/assets/");
  res.writeHead(200, {
    "content-type": MIME_TYPES[extension] ?? "application/octet-stream",
    "content-length": stats.size,
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    ...(extension === ".html" ? { "content-security-policy": APP_CSP } : {}),
  });
  await pipeline(createReadStream(filePath), res);
}

// ── Routing ──────────────────────────────────────────────────────────────────────────────

async function route(req, res) {
  authorize(req);
  const url = new URL(req.url ?? "/", "http://taskflow.invalid");
  const { pathname } = url;
  const method = req.method ?? "GET";
  if (method !== "GET") assertSameOrigin(req);

  if (pathname === "/api/health" && method === "GET") return sendJson(res, 200, { ok: true });

  if (pathname === "/api/workspace") {
    if (method === "GET") return await getWorkspace(res);
    if (method === "PUT") return await putWorkspace(req, res);
    throw new HttpError(405, "Method not allowed.");
  }

  const taskMatch = pathname.match(/^\/api\/attachments\/task\/([^/]+)$/);
  if (taskMatch) {
    const taskId = decodeURIComponent(taskMatch[1]);
    if (method === "POST") return await uploadAttachment(req, res, taskId);
    if (method === "DELETE") return await clearTaskAttachments(res, taskId);
    throw new HttpError(405, "Method not allowed.");
  }

  if (pathname === "/api/attachments/file") {
    const requestedPath = url.searchParams.get("path") ?? "";
    if (method === "GET") return await sendAttachment(res, requestedPath);
    if (method === "DELETE") return await removeAttachment(res, requestedPath);
    throw new HttpError(405, "Method not allowed.");
  }

  if (pathname.startsWith("/api/")) throw new HttpError(404, "Unknown API endpoint.");
  if (method !== "GET") throw new HttpError(405, "Method not allowed.");
  return await sendStatic(res, pathname);
}

const server = http.createServer((req, res) => {
  const started = Date.now();
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.on("finish", () => {
    log(`${req.method} ${req.url?.split("?")[0]} ${res.statusCode} ${Date.now() - started}ms`);
  });

  route(req, res).catch((error) => {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) log(`ERROR ${req.method} ${req.url}: ${error?.stack ?? error}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendJson(res, status, {
      error: status === 500 ? "TaskFlow's web server hit an unexpected error." : error.message,
    });
  });
});

server.listen(PORT, HOST, () => {
  log(
    `TaskFlow web listening on http://${HOST}:${PORT} (data ${DATA_DIR}, ${ALLOWED_LOGINS.size} allowed Tailscale login(s))`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
