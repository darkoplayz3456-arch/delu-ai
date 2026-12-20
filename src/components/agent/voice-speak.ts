"use client";

/**
 * Android Agent voice output plumbing — text-to-speech helper + global event wiring.
 *
 * Any component can request speech without owning state by dispatching:
 *   window.dispatchEvent(new CustomEvent("delu-speak", { detail: { text } }))
 *
 * `initVoiceSpeak()` wires that event to `speak()` (only when auto-speak is
 * enabled) and is safe to call multiple times.
 *
 * TTS runs entirely in the browser via the Web Speech API — no server round
 * trip, no API keys, works on every deployment.
 */

export const AUTO_SPEAK_KEY = "delu-auto-speak";

const SPEAK_EVENT = "delu-speak";

interface SpeakEventDetail {
  text: string;
}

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
  if (typeof window === "undefined") return;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* not available */
  }
}

/** Speaks the given text aloud via the browser speech engine. */
export async function speak(text: string): Promise<void> {
  const clipped = (text ?? "").trim().slice(0, 4000);
  if (!clipped || typeof window === "undefined") return;
  if (!("speechSynthesis" in window)) return;

  stopSpeaking();
  try {
    const utter = new SpeechSynthesisUtterance(clipped);
    utter.rate = 1.05;
    utter.pitch = 1;
    // Pick a matching voice when one is available (prefer English).
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((v) => /en[-_]/i.test(v.lang)) ?? voices[0];
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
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
