import type { ProviderId } from './types';

/**
 * Single source of truth for provider labels and selectable models.
 * The built-in engine (zai) runs GLM automatically with no key — its model
 * field stays empty. Real per-model selection is available through the
 * "GLM (Z.ai API)" provider or any BYOK provider below.
 */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  zai: 'Frek Ai engine',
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
  zai: [],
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
