"use client";

/**
 * Persistent anonymous device identity — the whole auth system in Android Agent.
 * The browser generates a random device id once and keeps it in localStorage;
 * the server maps it to a workspace user (device-<id>@delu.local). No email,
 * no OTP, no password — one POST and the user is in.
 *
 * Storage-resilient: when localStorage is BLOCKED (cross-site preview iframes
 * with tracking protection, Safari private mode, storage disabled), we fall
 * back to an in-memory id so sign-in ALWAYS works — it just will not survive
 * a page reload in that restricted environment.
 */
const DEVICE_KEY = "delu-device-id";
const NAME_KEY = "delu-display-name";

// In-memory mirrors used only when localStorage throws (blocked storage).
let memoryDeviceId: string | null = null;
let memoryName: string | null = null;

function randomId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getDeviceId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = randomId();
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    // Blocked storage (third-party iframe / private mode): session-scoped id.
    if (!memoryDeviceId) memoryDeviceId = randomId();
    return memoryDeviceId;
  }
}

export function getSavedName(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(NAME_KEY);
  } catch {
    return memoryName;
  }
}

export function saveDisplayName(name: string): void {
  memoryName = name;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage full / private mode — memory copy keeps it for this page */
  }
}
