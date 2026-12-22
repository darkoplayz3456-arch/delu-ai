"use client";

/**
 * Session token storage for environments where cookies do not survive —
 * e.g. the app running inside a cross-site preview iframe with third-party
 * cookies blocked. The token mirrors the server-side session and is sent as
 * `Authorization: Bearer <token>` on every API call.
 *
 * Storage-resilient: when localStorage is BLOCKED (tracking protection in
 * third-party iframes, Safari private mode), the token is held in memory so
 * the signed-in tab keeps working; only a reload loses the session there.
 */

const TOKEN_KEY = "frek_auth_token";

let memoryToken: string | null = null;

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return memoryToken;
  }
}

export function storeToken(token: string | null): void {
  memoryToken = token;
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — in-memory copy keeps this tab signed in */
  }
}

/** True when a session token is present (localStorage or in-memory mirror). */
export function hasStoredToken(): boolean {
  return getStoredToken() !== null;
}

/** Headers to merge into every authenticated API request. */
export function authHeaders(): Record<string, string> {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
