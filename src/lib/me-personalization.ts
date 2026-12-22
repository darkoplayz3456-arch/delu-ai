/**
 * Shared user personalization profile — safe to import from client and
 * server (no side effects, no secrets). Stored as JSON on the User row
 * (`User.personalization`) and injected into the agent's system prompt.
 */
export interface PersonalizationProfile {
  /** What the agent should call the user. */
  nickname?: string;
  /** Their role / occupation / context. */
  occupation?: string;
  /** Behavioral traits the user picked, e.g. "blunt", "encouraging". */
  traits?: string[];
  /** Free-form "about me" the user wrote. */
  about?: string;
  /** Response depth preference. */
  verbosity?: 'concise' | 'balanced' | 'detailed';
}

/** Trait chips offered in Settings → Personalization (optional, multi-select). */
export const PERSONALIZATION_TRAITS = [
  'Be direct and blunt',
  'Be encouraging',
  'Explain like a mentor',
  'Minimal chatter',
  'Use examples',
  'Ask before big decisions',
  'Show code first',
  'Casual tone',
  'Formal tone',
  'Use emojis sparingly',
] as const;

export function emptyPersonalization(): PersonalizationProfile {
  return { nickname: '', occupation: '', traits: [], about: '', verbosity: 'balanced' };
}

/** Parses + sanitizes the stored personalization JSON (server-side helper). */
export function parsePersonalization(raw: string | null | undefined): PersonalizationProfile | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PersonalizationProfile>;
    if (!p || typeof p !== 'object') return null;
    return {
      nickname: typeof p.nickname === 'string' ? p.nickname.slice(0, 60) : undefined,
      occupation: typeof p.occupation === 'string' ? p.occupation.slice(0, 120) : undefined,
      traits: Array.isArray(p.traits)
        ? p.traits.filter((t): t is string => typeof t === 'string').slice(0, 10).map((t) => t.slice(0, 40))
        : undefined,
      about: typeof p.about === 'string' ? p.about.slice(0, 1200) : undefined,
      verbosity:
        p.verbosity === 'concise' || p.verbosity === 'detailed' || p.verbosity === 'balanced'
          ? p.verbosity
          : undefined,
    };
  } catch {
    return null;
  }
}
