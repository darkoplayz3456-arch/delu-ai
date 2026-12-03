"use client";

/**
 * Persistent anonymous device identity — the whole auth system in Delu Ai.
 * The browser generates a random device id once and keeps it in localStorage;
 * the server maps it to a workspace user (device-<id>@delu.local). No email,
 * no OTP, no password — one POST and the user is in.
 */
const DEVICE_KEY = "delu-device-id";
const NAME_KEY = "delu-display-name";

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
  let id = window.localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = randomId();
    window.localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function getSavedName(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(NAME_KEY);
}

export function saveDisplayName(name: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage full / private mode — non-fatal */
  }
}
