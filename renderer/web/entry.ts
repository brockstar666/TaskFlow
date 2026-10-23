/**
 * Browser build entry (web/vite.config.mjs). Order matters:
 * 1. the window.glazeAPI stand-in, before any renderer module can look for it,
 * 2. the SDK component CSS, which the Glaze host injects natively,
 * 3. browser-only style fixes, then the unchanged desktop renderer,
 * 4. the installable-app pieces (service worker, offline banner).
 */

import "./glaze-web-shim";
import "@glaze/core/components.css";
import "./web.css";
import "../main/index.tsx";
import "./pwa";
