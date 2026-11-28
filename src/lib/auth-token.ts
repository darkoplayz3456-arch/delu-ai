"use client";

/**
 * Session token storage for environments where cookies do not survive —
 * e.g. the app running inside a cross-site preview iframe with third-party
 * cookies blocked. The token mirrors the server-side session and is sent as
 * `Authorization: Bearer <token>` on every API call.
 */

const TOKEN_KEY = "frek_auth_token";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — cookie-only mode */
  }
}

/** Headers to merge into every authenticated API request. */
export function authHeaders(): Record<string, string> {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
