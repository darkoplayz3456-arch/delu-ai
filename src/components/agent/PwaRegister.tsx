"use client";

import { useEffect } from "react";

/**
 * Registers the Android Agent service worker (PWA) with a self-updating flow:
 * - checks for a new worker on load, on focus and on an interval
 * - a waiting worker is told to SKIP_WAITING right away
 * - once the new worker takes control the page reloads once
 * → deploys propagate automatically, users can never stay stuck on a
 *   stale (or previously broken 500) build.
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;

    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };

    const onFocus = () => {
      if (document.visibilityState === "visible") {
        navigator.serviceWorker.getRegistration().then((reg) => reg?.update().catch(() => {}));
      }
    };

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then((reg) => {
          reg.addEventListener("controllerchange", onControllerChange);
          reg.addEventListener("updatefound", () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener("statechange", () => {
              // "installed" = new worker is waiting to take over → activate
              // it immediately so the updated deploy propagates on its own.
              if (next.state === "installed" && navigator.serviceWorker.controller) {
                next.postMessage("SKIP_WAITING");
              }
            });
          });
          // Periodic update pings (cheap, browser-handled).
          const interval = setInterval(
            () => reg.update().catch(() => {}),
            60_000,
          );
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
