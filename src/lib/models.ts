import type { ProviderId } from './types';

/**
 * Single source of truth for provider labels and selectable models.
 * The built-in engine (zai) runs GLM flagship (glm-4.6) with no key by
 * default; users can switch it to a faster variant in the model picker.
 */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  zai: 'Open Claude engine',
  zai_api: 'GLM (Z.ai API)',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  custom: 'Custom (OpenAI-compatible)',
};

/** Friendly display names for models (shown in the picker). */
export const MODEL_LABELS: Record<string, string> = {
  'glm-4.6': 'GLM-4.6 (flagship)',
  'glm-4.5': 'GLM-4.5',
  'glm-4.5-air': 'GLM-4.5-Air (fast)',
  'glm-4.5-flash': 'GLM-4.5-Flash (fastest)',
  'glm-4.5v': 'GLM-4.5V (vision)',
  'glm-4-flash': 'GLM-4-Flash',
  'glm-4-plus': 'GLM-4-Plus',
  'glm-4-long': 'GLM-4-Long (128k)',
};

/** Rich metadata for the composer model picker. */
export interface ModelInfo {
  id: string;
  label: string;
  blurb: string;
  badges: string[];
}

/**
 * Models selectable for the built-in engine (all available via the SDK —
 * no API key required). Ordered flagship-first.
 */
export const BUILTIN_MODELS: ModelInfo[] = [
  {
    id: 'glm-4.6',
    label: 'GLM-4.6',
    blurb: 'Flagship. Elite coding, planning and agentic work — the default brain.',
    badges: ['Flagship'],
  },
  {
    id: 'glm-4.5',
    label: 'GLM-4.5',
    blurb: 'Previous flagship — strong reasoning with a large skill floor.',
    badges: [],
  },
  {
    id: 'glm-4.5-air',
    label: 'GLM-4.5-Air',
    blurb: 'Lighter and quicker for everyday tasks; keeps solid reasoning.',
    badges: ['Fast'],
  },
  {
    id: 'glm-4.5-flash',
    label: 'GLM-4.5-Flash',
    blurb: 'Fastest replies — great for quick questions and short edits.',
    badges: ['Fast'],
  },
  {
    id: 'glm-4.5v',
    label: 'GLM-4.5V',
    blurb: 'Multimodal vision — reads screenshots, UI mockups and images.',
    badges: ['Vision'],
  },
  {
    id: 'glm-4-long',
    label: 'GLM-4-Long',
    blurb: 'Huge 128k context for whole-repo drops and long documents.',
    badges: ['128k'],
  },
  {
    id: 'glm-4-plus',
    label: 'GLM-4-Plus',
    blurb: 'Classic plus-tier — steady generalist with broad knowledge.',
    badges: [],
  },
  {
    id: 'glm-4-flash',
    label: 'GLM-4-Flash',
    blurb: 'Legacy speed dial — cheap, snappy, simple requests.',
    badges: ['Legacy'],
  },
];

export const PROVIDER_BASE_URLS: Record<ProviderId, string> = {
  zai: '',
  zai_api: 'https://api.z.ai/api/paas/v4',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  custom: '',
};

export const PROVIDER_MODELS: Record<ProviderId, string[]> = {
  zai: ['glm-4.6', 'glm-4.5-air', 'glm-4.5-flash', 'glm-4.5v'],
  zai_api: [
    'glm-4.6',
    'glm-4.5',
    'glm-4.5-air',
    'glm-4.5-flash',
    'glm-4.5v',
    'glm-4-plus',
    'glm-4-long',
    'glm-4-flash',
  ],
  openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
  anthropic: [
    'claude-sonnet-4-5-20250929',
    'claude-opus-4-1-20250805',
    'claude-3-7-sonnet-latest',
    'claude-3-5-haiku-latest',
  ],
  openrouter: [
    'z-ai/glm-4.6',
    'z-ai/glm-4.5-air',
    'openai/gpt-4o',
    'anthropic/claude-sonnet-4',
    'google/gemini-2.5-flash',
    'deepseek/deepseek-chat',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
  ],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  custom: [],
};

export const PROVIDER_NEEDS_KEY: Record<ProviderId, boolean> = {
  zai: false,
  zai_api: true,
  openai: true,
  anthropic: true,
  openrouter: true,
  groq: true,
  deepseek: true,
  custom: true,
};
