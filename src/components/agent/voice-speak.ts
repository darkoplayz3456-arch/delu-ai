"use client";

/**
 * Android Agent voice output plumbing — text-to-speech helper + global event wiring.
 *
 * Any component can request speech without owning state by dispatching:
 *   window.dispatchEvent(new CustomEvent("delu-speak", { detail: { text } }))
 *
 * `initVoiceSpeak()` wires that event to `speak()` (only when auto-speak is
 * enabled) and is safe to call multiple times.
 */

import { authHeaders } from "@/lib/auth-token";

export const AUTO_SPEAK_KEY = "delu-auto-speak";

const MAX_TTS_CHARS = 4000;
const SPEAK_EVENT = "delu-speak";

interface SpeakEventDetail {
  text: string;
}

let currentAudio: HTMLAudioElement | null = null;
let wired = false;

/** Reads the persisted auto-speak preference. Defaults to off. */
export function isAutoSpeakEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(AUTO_SPEAK_KEY) === "1";
  } catch {
    return false;
  }
}

/** Cancels any in-flight spoken audio. */
export function stopSpeaking(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = "";
    } catch {
      /* already released */
    }
    currentAudio = null;
  }
}

/** Speaks the given text aloud via /api/voice/speak, cancelling previous playback. */
export async function speak(text: string): Promise<void> {
  const clipped = (text ?? "").trim().slice(0, MAX_TTS_CHARS);
  if (!clipped) return;

  stopSpeaking();
  try {
    const res = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ text: clipped }),
    });
    if (!res.ok) throw new Error(`Speech failed (HTTP ${res.status})`);

    const blob = await res.blob();
    // A newer speak() may have started while we were fetching.
    stopSpeaking();
    const audio = new Audio(URL.createObjectURL(blob));
    currentAudio = audio;
    audio.addEventListener("ended", () => {
      if (currentAudio === audio) currentAudio = null;
      URL.revokeObjectURL(audio.src);
    });
    await audio.play();
  } catch {
    // Speech is a background nicety — never surface an error UI for it.
  }
}

/**
 * Wires the global "delu-speak" CustomEvent to speak() when auto-speak is
 * enabled. Idempotent; only touches DOM APIs in the browser.
 */
export function initVoiceSpeak(): void {
  if (typeof window === "undefined" || wired) return;
  wired = true;

  window.addEventListener(SPEAK_EVENT, (event) => {
    const detail = (event as CustomEvent<SpeakEventDetail>).detail;
    if (!detail?.text || !isAutoSpeakEnabled()) return;
    void speak(detail.text);
  });

  // Changing a conversation or navigating away should not leave audio playing.
  window.addEventListener("beforeunload", stopSpeaking);
}
