/**
 * Browser build only: the installable-app side of the web build.
 *
 * - Registers the service worker (./service-worker.js → sw.js) so the Home Screen app opens
 *   without the Mac and shows the last boards it saw.
 * - While the boards on screen come from that saved copy, shows a read-only banner and keeps
 *   asking for fresh data, so the app recovers by itself once the Mac is reachable again.
 * - When a newer build takes over, offers a reload.
 */

import { toast } from "@glaze/core/components";

import { CONNECTION_EVENT, type ConnectionDetail } from "./glaze-web-shim";

const RETRY_MS = 15000;

// ── Service worker ───────────────────────────────────────────────────────────────────────

if ("serviceWorker" in navigator) {
  // A page that was already controlled is being replaced by a newer build. On the very first
  // visit the boards were loaded before the worker took over, so nothing is saved for offline
  // use yet; load them once more, through the worker.
  const hadController = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      requestRefresh();
      return;
    }
    toast("TaskFlow was updated.", {
      duration: Infinity,
      action: { label: "Reload", onClick: () => window.location.reload() },
    });
  });
  navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((error: unknown) => {
    console.warn("[TaskFlow web] Offline support is unavailable:", error);
  });
}

// ── Offline banner ───────────────────────────────────────────────────────────────────────

const banner = document.createElement("div");
banner.className = "taskflow-offline-banner";
banner.setAttribute("role", "status");
banner.textContent = "Can't reach the Mac. Showing the last synced boards; changes won't save.";

let retryTimer: number | undefined;

/** React Query refetches the boards on `visibilitychange` (it listens on window); nudge it. */
function requestRefresh() {
  if (document.visibilityState === "visible") window.dispatchEvent(new Event("visibilitychange"));
}

function setOffline(offline: boolean) {
  document.documentElement.classList.toggle("is-offline", offline);
  if (offline) {
    if (!banner.isConnected) document.body.append(banner);
    retryTimer ??= window.setInterval(requestRefresh, RETRY_MS);
  } else {
    banner.remove();
    window.clearInterval(retryTimer);
    retryTimer = undefined;
  }
}

window.addEventListener(CONNECTION_EVENT, (event) => {
  setOffline((event as CustomEvent<ConnectionDetail>).detail.offline);
});
window.addEventListener("online", requestRefresh);
