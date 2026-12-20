"use client";

import { useEffect } from "react";

/**
 * Registers the PhysiX service worker (PWA) with a self-updating flow:
 * - production only (in dev the SW fights HMR and force-reloads the page)
 * - checks for a new worker on load, on focus and on an interval
 * - a waiting worker is told to SKIP_WAITING right away
 * - once the new worker takes control the page reloads once — BUT never while
 *   an agent run is streaming: the reload is deferred until the stream ends.
 *   (This was the root cause of "it just reset my chat" mid-run.)
 */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") return;

    let reloading = false;
    const controllerChanged = () => {
      if (reloading) return;
      // Defer the reload while an agent run is live — the runtime publishes
      // (streaming) into __physixRuntime so we never yank the page mid-stream.
      const w = window as typeof window & { __physixRuntime?: { streaming: boolean } };
      const busy = () => w.__physixRuntime?.streaming === true;
      if (!busy()) {
        reloading = true;
        window.location.reload();
        return;
      }
      const timer = setInterval(() => {
        if (!busy()) {
          clearInterval(timer);
          reloading = true;
          window.location.reload();
        }
      }, 1000);
      // Hard cap: never wait more than 15 minutes.
      setTimeout(() => clearInterval(timer), 15 * 60_000);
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
          reg.addEventListener("controllerchange", controllerChanged);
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
