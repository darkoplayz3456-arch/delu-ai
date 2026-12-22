"use client";

import { useEffect } from "react";

/**
 * Registers the PhysiX service worker (PWA).
 *
 * THE CHAT-RESET BUG (fixed for good): this file used to force
 * `window.location.reload()` whenever a new service worker took control.
 * The reload was deferred while streaming — which meant it fired the instant
 * a response finished: "I talk, I get one response, the app resets." Every
 * deploy also nuked every open session the same way.
 *
 * Now: NO forced reloads, ever. A new worker activates via skipWaiting and
 * serves on the user's NEXT natural navigation. The app shell is the same
 * route, so nothing needs a reload to work. The runtime additionally persists
 * the active conversation id and restores it on boot, so even a real reload
 * (user pull-to-refresh, OS kill) lands back inside the same chat.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") return;

    const onFocus = () => {
      if (document.visibilityState === "visible") {
        navigator.serviceWorker.getRegistration().then((reg) => reg?.update().catch(() => {}));
      }
    };

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then((reg) => {
          // A waiting worker activates immediately (see sw.js skipWaiting) so
          // deploys propagate on their own — but we NEVER reload the page.
          reg.addEventListener("updatefound", () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener("statechange", () => {
              if (next.state === "installed" && navigator.serviceWorker.controller) {
                next.postMessage("SKIP_WAITING");
              }
            });
          });
          // Periodic update pings (cheap, browser-handled).
          const interval = setInterval(() => reg.update().catch(() => {}), 60_000);
          document.addEventListener("visibilitychange", onFocus);
          window.addEventListener("focus", onFocus);
          window.addEventListener("beforeunload", () => clearInterval(interval), {
            once: true,
          });
        })
        .catch(() => {});
    };

    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}

export default PwaRegister;
