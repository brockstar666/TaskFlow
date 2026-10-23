// web/vite.config.mjs — builds the unchanged desktop renderer as a browser app (TaskFlow PWA).
//
//   sh web/run.sh build      → web/dist, served by web/server.mjs
//
// Mirrors Glaze's own renderer build (createViteConfig in the SDK's build.js) with three
// differences a browser needs:
// 1. Everything Glaze leaves to the host is bundled: React, React Query, sonner and the
//    @glaze/core modules come from the same SDK files the host's import map serves, and the
//    SDK's component CSS and Inter font (glaze-core:// URLs in the app) become assets.
// 2. Two modules are swapped for browser stand-ins in renderer/web/: "@glaze/core/components"
//    (native menus → DOM menus) and "@tanstack/react-router" (memory → hash history).
// 3. renderer/web/entry.ts installs a window.glazeAPI that talks HTTP to web/server.mjs.
// A guard fails the build when the renderer starts using an SDK export that has not been
// checked in a browser, so a desktop change can't silently break the web app. The build also
// emits what makes it installable: a manifest, Home Screen icons made from the Glaze app icon,
// and the service worker with the exact list of files to keep offline.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const WEB_DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = path.resolve(WEB_DIR, "..");
const RENDERER = path.join(SOURCES, "renderer");
const RENDERER_WEB = path.join(RENDERER, "web");
// Same SDK locations glaze.ts searches: host-provided first, then the deployed layout.
const SDK = process.env.GLAZE_SDK_PATH
  ? path.resolve(process.env.GLAZE_SDK_PATH, "@glaze/core")
  : path.resolve(SOURCES, "../../.sdk/@glaze/core");
if (!existsSync(path.join(SDK, "components.js"))) {
  throw new Error(`[web] Glaze SDK not found at ${SDK}. Open Glaze once, then rebuild.`);
}
const VENDOR = path.join(SDK, "vendor");
const SHIMS = path.join(SDK, "cli/build/shims");

const STYLES_CSS = path.join(RENDERER, "styles.css");
const SDK_COMPONENTS_CSS = path.join(SDK, "components.css");
const WEB_COMPONENTS = path.join(RENDERER_WEB, "components.tsx");
const WEB_ROUTER = path.join(RENDERER_WEB, "router.ts");

/**
 * SDK exports the renderer may use, each checked in the browser build (2026-10-23).
 * Native-backed ones (menus, selects, date picker) work through renderer/web/.
 * Adding one here means: try it in a browser first.
 */
const WEB_CHECKED_EXPORTS = {
  "@glaze/core/components": new Set([
    "AlertDialog", "Badge", "Button", "Callout", "Checkbox", "ContextMenu", "ContextMenuCheckboxItem",
    "ContextMenuContent", "ContextMenuGroup", "ContextMenuItem", "ContextMenuLabel", "ContextMenuSeparator",
    "ContextMenuSub", "ContextMenuTrigger", "Dialog", "DialogBody", "DialogClose", "DialogContent",
    "DialogDescription", "DialogFooter", "DialogHeader", "DialogTitle", "DropdownMenu",
    "DropdownMenuCheckboxItem", "DropdownMenuContent", "DropdownMenuGroup", "DropdownMenuItem",
    "DropdownMenuLabel", "DropdownMenuSeparator", "DropdownMenuSub", "DropdownMenuTrigger", "EmptyState",
    "ErrorBoundaryView", "Field", "FieldContent", "FieldGroup", "FieldLabel", "FieldSet", "Input", "Label",
    "List", "Markdown", "NativeDatePickerRoot", "NativeDatePickerTrigger", "NativeDatePickerValue",
    "RadioGroup", "RadioGroupItem", "ScrollArea", "SegmentedControl", "SegmentedControlItem", "Select",
    "SelectContent", "SelectGroup", "SelectItem", "SelectLabel", "SelectSeparator", "SelectTrigger",
    "SelectValue", "Separator", "Sidebar", "SidebarFooter", "SidebarList", "SidebarListGroup",
    "SidebarListItem", "SplitView", "Status", "Text", "Textarea", "Toaster", "Toolbar", "ToolbarContent",
    "ToolbarSearchButton", "ToolbarTitle", "TooltipProvider", "toast",
  ]),
  "@glaze/core/hooks": new Set(["useConnection", "useEnvironment", "useTheme"]),
  "@glaze/core/utils": new Set(["cn", "initLogging"]),
};

const SDK_IMPORT = /import\s*(type\s+)?\{([^}]*)\}\s*from\s*["'](@glaze\/core\/[a-z]+)["']/g;

/** Fails the build when renderer code imports an SDK export nobody has tried in a browser. */
const webCheckedSdkImports = {
  name: "taskflow-web:checked-sdk-imports",
  enforce: "pre",
  transform(code, id) {
    const file = id.split("?")[0];
    if (!file.startsWith(RENDERER + path.sep) || file.startsWith(RENDERER_WEB + path.sep)) return;
    for (const match of code.matchAll(SDK_IMPORT)) {
      const checked = WEB_CHECKED_EXPORTS[match[3]];
      if (match[1] || !checked) continue;
      for (const entry of match[2].split(",")) {
        const name = entry.trim().split(/\s+as\s+/)[0];
        if (!name || name.startsWith("type ")) continue;
        if (!checked.has(name)) {
          this.error(
            `${path.relative(SOURCES, file)} uses ${name} from ${match[3]}, which hasn't been checked in the ` +
              `browser build. Confirm it works without the Glaze host (native-backed SDK pieces need a stand-in ` +
              `in renderer/web/), then add it to WEB_CHECKED_EXPORTS in web/vite.config.mjs.`,
          );
        }
      }
    }
  },
};

/** Routes the two swapped modules to their stand-ins, except from inside the stand-ins. */
const webModuleSwaps = {
  name: "taskflow-web:module-swaps",
  enforce: "pre",
  async resolveId(source, importer) {
    const from = importer?.split("?")[0];
    if (source === "@glaze/core/preload") {
      this.error("renderer/preload.ts belongs to the Glaze host and must never reach the browser build.");
    }
    if (source === "@glaze/core/components") {
      return from === WEB_COMPONENTS ? path.join(SDK, "components.js") : WEB_COMPONENTS;
    }
    if (source === "@tanstack/react-router" && from !== WEB_ROUTER) return WEB_ROUTER;
    return null;
  },
};

/**
 * The same framework prefix Glaze's build puts in front of renderer/styles.css. Also drops
 * the line that keeps renderer/web/ out of the desktop CSS, so this build still scans it.
 */
const WEB_SOURCE_EXCLUSION = '@source not "./web/**/*";';
const glazeFrameworkCss = {
  name: "taskflow-web:framework-css",
  enforce: "pre",
  transform(code, id) {
    if (path.resolve(id.split("?")[0]) !== STYLES_CSS) return;
    if (!code.includes(WEB_SOURCE_EXCLUSION)) {
      this.error(`renderer/styles.css no longer contains ${WEB_SOURCE_EXCLUSION}; update web/vite.config.mjs.`);
    }
    return {
      code:
        '@import "@glaze/core/components.tailwind.css";\n@import "tailwindcss";\n\n' +
        code.replace(WEB_SOURCE_EXCLUSION, ""),
      map: null,
    };
  },
};

const PACKAGE = JSON.parse(readFileSync(path.join(SOURCES, "package.json"), "utf-8"));
const APP_NAME = PACKAGE.productName ?? "TaskFlow";
// Glaze keeps the app icon here (1024px, opaque); the Home Screen icons follow it.
const APP_ICON = path.join(SOURCES, "app-icon.png");
const ICON_SIZES = [180, 192, 512];
const SERVICE_WORKER = path.join(RENDERER_WEB, "service-worker.js");
// Match the page background (--bg) so the status bar blends in, in either appearance.
const THEME_COLORS = { light: "#ffffff", dark: "#000000" };

/** Manifest, icons, iOS head tags and the generated service worker. */
const installableApp = {
  name: "taskflow-web:installable-app",
  enforce: "post",
  transformIndexHtml: {
    order: "post",
    handler: () => [
      { tag: "meta", attrs: { name: "description", content: PACKAGE.description ?? "" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "manifest", href: "./manifest.webmanifest" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "icon", type: "image/png", sizes: "192x192", href: "./icons/icon-192.png" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "apple-touch-icon", href: "./icons/icon-180.png" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "apple-mobile-web-app-title", content: APP_NAME }, injectTo: "head" },
      { tag: "meta", attrs: { name: "apple-mobile-web-app-capable", content: "yes" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "mobile-web-app-capable", content: "yes" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "apple-mobile-web-app-status-bar-style", content: "default" }, injectTo: "head" },
      ...Object.entries(THEME_COLORS).map(([scheme, color]) => ({
        tag: "meta",
        attrs: { name: "theme-color", content: color, media: `(prefers-color-scheme: ${scheme})` },
        injectTo: "head",
      })),
    ],
  },
  generateBundle(_options, bundle) {
    // Files emitted here don't show up in `bundle` until later, so track them for the precache.
    const emitted = new Map();
    const emit = (fileName, source) => {
      this.emitFile({ type: "asset", fileName, source });
      emitted.set(fileName, source);
    };

    if (!existsSync(APP_ICON)) this.error(`[web] ${APP_ICON} is missing; open TaskFlow in Glaze once, then rebuild.`);
    const scratch = mkdtempSync(path.join(os.tmpdir(), "taskflow-icons-"));
    try {
      for (const size of ICON_SIZES) {
        const out = path.join(scratch, `icon-${size}.png`);
        execFileSync("sips", ["-s", "format", "png", "-z", String(size), String(size), APP_ICON, "--out", out], {
          stdio: "ignore",
        });
        emit(`icons/icon-${size}.png`, readFileSync(out));
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }

    emit(
      "manifest.webmanifest",
      `${JSON.stringify(
        {
          id: "./",
          name: APP_NAME,
          short_name: APP_NAME,
          description: PACKAGE.description ?? "",
          start_url: "./",
          scope: "./",
          display: "standalone",
          background_color: THEME_COLORS.light,
          theme_color: THEME_COLORS.light,
          icons: [192, 512].map((size) => ({
            src: `icons/icon-${size}.png`,
            sizes: `${size}x${size}`,
            type: "image/png",
          })),
        },
        null,
        2,
      )}\n`,
    );

    // Everything the app needs offline. The page itself is cached under "./" so navigations
    // to the app's root fall back to it; the version changes whenever any file does.
    if (!bundle["index.html"]) this.error("[web] index.html was not in the bundle when the service worker was built.");
    const sources = new Map(emitted);
    for (const [name, output] of Object.entries(bundle)) {
      sources.set(name, output.type === "chunk" ? output.code : output.source);
    }
    const files = [...sources.keys()].sort();
    const version = createHash("sha256");
    for (const name of files) version.update(name).update(sources.get(name));
    const precache = files.map((name) => (name === "index.html" ? "./" : name));
    this.emitFile({
      type: "asset",
      fileName: "sw.js",
      source: readFileSync(SERVICE_WORKER, "utf-8")
        .replace("__TASKFLOW_VERSION__", version.digest("hex").slice(0, 16))
        .replace('"__TASKFLOW_PRECACHE__"', JSON.stringify(JSON.stringify(precache))),
    });
  },
};

/** components.css loads Inter from glaze-core://fonts/; bundle the font files instead. */
const glazeSdkFonts = {
  name: "taskflow-web:sdk-fonts",
  enforce: "pre",
  transform(code, id) {
    if (path.resolve(id.split("?")[0]) !== SDK_COMPONENTS_CSS) return;
    return { code: code.replaceAll("glaze-core://fonts/", "./fonts/"), map: null };
  },
};

export default defineConfig({
  root: RENDERER_WEB,
  base: "./",
  cacheDir: path.join(WEB_DIR, ".vite-cache"),
  publicDir: false,
  plugins: [
    webCheckedSdkImports,
    webModuleSwaps,
    glazeFrameworkCss,
    glazeSdkFonts,
    react(),
    // React Compiler on app code only, as in Glaze's build; never over the prebuilt SDK bundles.
    babel({
      presets: [reactCompilerPreset()],
      exclude: [/[/\\]node_modules[/\\]/, /[/\\]\.sdk[/\\]/],
    }),
    tailwindcss(),
    installableApp,
  ],
  define: {
    __APP_DISPLAY_NAME__: JSON.stringify(APP_NAME),
  },
  resolve: {
    alias: [
      // The vendor bundles the host serves through its import map: one React for app and SDK,
      // and `sonner`, which the SDK needs but the app doesn't install.
      { find: /^react$/, replacement: `${VENDOR}/react.js` },
      { find: /^react\/jsx-runtime$/, replacement: `${VENDOR}/react-jsx-runtime.js` },
      { find: /^react\/jsx-dev-runtime$/, replacement: `${VENDOR}/react-jsx-dev-runtime.js` },
      { find: /^react\/compiler-runtime$/, replacement: `${VENDOR}/react-compiler-runtime.js` },
      { find: /^react-dom$/, replacement: `${VENDOR}/react-dom.js` },
      { find: /^react-dom\/client$/, replacement: `${VENDOR}/react-dom-client.js` },
      { find: /^@tanstack\/react-query$/, replacement: `${VENDOR}/tanstack-react-query.js` },
      { find: /^sonner$/, replacement: `${VENDOR}/sonner.js` },
      { find: /^@glaze\/core\/(hooks|utils|ipc)$/, replacement: `${SDK}/$1.js` },
      { find: /^@glaze\/core\/(components\.css|components\.tailwind\.css)$/, replacement: `${SDK}/$1` },
      { find: "@renderer", replacement: RENDERER },
      // Same use-sync-external-store shims Glaze's build installs.
      {
        find: /^use-sync-external-store\/(shim\/)?with-selector(\.js)?$/,
        replacement: `${SHIMS}/use-sync-external-store-with-selector-shim.js`,
      },
      {
        find: /^use-sync-external-store(\/shim)?(\/index(\.js)?)?$/,
        replacement: `${SHIMS}/use-sync-external-store-shim.js`,
      },
    ],
  },
  build: {
    outDir: path.join(WEB_DIR, "dist"),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        // Long-lived caching: the SDK and React change with Glaze updates, app code more often.
        codeSplitting: {
          groups: [
            { name: "react-vendor", test: /[/\\]\.sdk[/\\]@glaze[/\\]core[/\\](vendor|cli)[/\\]/ },
            { name: "glaze-sdk", test: /[/\\]\.sdk[/\\]@glaze[/\\]core[/\\]/ },
            { name: "npm", test: /[/\\]node_modules[/\\]/ },
          ],
        },
      },
    },
  },
});
