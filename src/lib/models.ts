import type { ProviderId } from './types';

/**
 * Single source of truth for provider labels and selectable models.
 * The built-in engine (zai) runs GLM models by Z.ai with no key — every model
 * under `zai` / `zai_api` below was verified live against the engine.
 */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  zai: 'Android Agent engine',
  zai_api: 'GLM (Z.ai API)',
  nvidia: 'NVIDIA NIM',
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
  'glm-4.5-air': 'GLM-4.5-Air',
  'glm-4.5-flash': 'GLM-4.5-Flash',
  'glm-4.5-x': 'GLM-4.5-X',
  'glm-4.6v': 'GLM-4.6V',
  'glm-4.5v': 'GLM-4.5V',
  'glm-4.1v-thinking-flash': 'GLM-4.1V-Thinking-Flash',
  'glm-4-long': 'GLM-4-Long (128k)',
  'glm-4-plus': 'GLM-4-Plus',
  'glm-4-32b-0414-128k': 'GLM-4-32B (128k)',
  'glm-4-air': 'GLM-4-Air',
  'glm-4-airx': 'GLM-4-AirX',
  'glm-4-flash': 'GLM-4-Flash',
  'glm-4-flashx': 'GLM-4-FlashX',
};

/** Rich metadata for the composer model picker. */
export interface ModelInfo {
  id: string;
  label: string;
  blurb: string;
  badges: string[];
}

/**
 * NVIDIA NIM models (verified live against integrate.api.nvidia.com with the
 * configured account key). Ultra is the 550B flagship; it can be briefly
 * "DEGRADED" upstream during maintenance — the rest are always-on.
 */
export const NVIDIA_MODELS: ModelInfo[] = [
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    label: 'Nemotron 3 Ultra 550B',
    blurb: 'NVIDIA flagship — 550B MoE (55B active). Heaviest reasoning in the catalog.',
    badges: ['Ultra', 'Flagship'],
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    label: 'Nemotron 3.5 Super VL 120B',
    blurb: 'Fast 120B MoE with vision — reads screenshots and UI mockups. Blazing quick.',
    badges: ['Vision', 'Fast'],
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'Nemotron 3.5 Lightning 30B',
    blurb: 'Reasoning-tuned 30B MoE — deep thinking at lightning speed.',
    badges: ['Reasoning', 'Fast'],
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    label: 'Nemotron 3 Nano Omni 30B',
    blurb: 'Omni-modal reasoning — text, images and more in one compact model.',
    badges: ['Omni'],
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    blurb: '1M-token context, vision + tools. Whole-repo drops in one prompt.',
    badges: ['1M ctx', 'Vision'],
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    label: 'Qwen 4 35B',
    blurb: 'Alibaba Qwen4 MoE — strong coding and multilingual generalist.',
    badges: [],
  },
  {
    id: 'z-ai/glm-5.3-flash',
    label: 'GLM 5.3 Flash',
    blurb: 'Z.ai GLM 5.3 on NVIDIA infra — quick reasoning for everyday work.',
    badges: ['Fast'],
  },
  {
    id: 'minimaxai/minimax-m3.1-flash',
    label: 'MiniMax M3.1 Flash',
    blurb: 'MiniMax flash tier — snappy generalist for chat and light coding.',
    badges: ['Fast'],
  },
  {
    id: 'bigcode/starcoder2-15b',
    label: 'StarCoder 2 15B',
    blurb: 'Purpose-built code completion across 600+ languages.',
    badges: ['Code'],
  },
  {
    id: 'stepfun-ai/step-5-preview',
    label: 'Step 5 Preview',
    blurb: 'StepFun preview frontier — experimental, may be briefly unavailable.',
    badges: ['Preview'],
  },
  {
    id: 'poolside/laguna-xs-2.1',
    label: 'Laguna XS 2.1',
    blurb: 'Poolside code-specialist — repository-aware completion and edits.',
    badges: ['Code'],
  },
  {
    id: 'thinkingmachines/inkling-2-mini',
    label: 'Inkling 2 Mini',
    blurb: 'Thinking Machines compact reasoner — crisp, fast, experimental.',
    badges: ['Fast', 'New'],
  },
];

/**
 * Models selectable for the built-in engine (all verified available via the
 * SDK — no API key required). Ordered flagship-first.
 */
export const BUILTIN_MODELS: ModelInfo[] = [
  {
    id: 'glm-4.6',
    label: 'GLM-4.6',
    blurb: 'Flagship. Elite coding, planning and agentic work — the default brain.',
    badges: ['Flagship'],
  },
  {
    id: 'glm-4.6v',
    label: 'GLM-4.6V',
    blurb: 'Newest multimodal — reads screenshots, mockups and images at flagship level.',
    badges: ['Vision', 'New'],
  },
  {
    id: 'glm-4.5',
    label: 'GLM-4.5',
    blurb: 'Previous flagship — strong reasoning with a large skill floor.',
    badges: [],
  },
  {
    id: 'glm-4.5-x',
    label: 'GLM-4.5-X',
    blurb: 'High-compute variant tuned for longer, harder reasoning chains.',
    badges: ['Reasoning'],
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
    blurb: 'Proven multimodal — screenshots, UI mockups, charts and photos.',
    badges: ['Vision'],
  },
  {
    id: 'glm-4.1v-thinking-flash',
    label: 'GLM-4.1V-Thinking-Flash',
    blurb: 'Compact vision model that reasons step-by-step about images.',
    badges: ['Vision', 'Fast'],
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
    id: 'glm-4-32b-0414-128k',
    label: 'GLM-4-32B',
    blurb: 'Open 32B workhorse with 128k context — dependable and light.',
    badges: ['128k'],
  },
  {
    id: 'glm-4-air',
    label: 'GLM-4-Air',
    blurb: 'Legacy speed tier for simple requests.',
    badges: ['Legacy'],
  },
  {
    id: 'glm-4-airx',
    label: 'GLM-4-AirX',
    blurb: 'Legacy — the accelerated Air variant.',
    badges: ['Legacy'],
  },
  {
    id: 'glm-4-flash',
    label: 'GLM-4-Flash',
    blurb: 'Legacy speed dial — cheap, snappy, simple requests.',
    badges: ['Legacy'],
  },
  {
    id: 'glm-4-flashx',
    label: 'GLM-4-FlashX',
    blurb: 'Legacy — the accelerated Flash variant.',
    badges: ['Legacy'],
  },
];

export const PROVIDER_BASE_URLS: Record<ProviderId, string> = {
  zai: '',
  zai_api: 'https://api.z.ai/api/paas/v4',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  custom: '',
};

export const PROVIDER_MODELS: Record<ProviderId, string[]> = {
  zai: BUILTIN_MODELS.map((m) => m.id),
  zai_api: [
    'glm-4.6',
    'glm-4.5',
    'glm-4.5-air',
    'glm-4.5-flash',
    'glm-4.5-x',
    'glm-4.6v',
    'glm-4.5v',
    'glm-4.1v-thinking-flash',
    'glm-4-long',
    'glm-4-plus',
    'glm-4-32b-0414-128k',
    'glm-4-flash',
  ],
  nvidia: NVIDIA_MODELS.map((m) => m.id),
  openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'o3', 'o4-mini'],
  anthropic: [
    'claude-sonnet-4-5-20250929',
    'claude-opus-4-1-20250805',
    'claude-haiku-4-5',
    'claude-3-7-sonnet-latest',
    'claude-3-5-haiku-latest',
  ],
  openrouter: [
    'z-ai/glm-4.6',
    'z-ai/glm-4.5-air',
    'deepseek/deepseek-chat',
    'deepseek/deepseek-r1',
    'openai/gpt-4o',
    'anthropic/claude-sonnet-4',
    'google/gemini-2.5-flash',
    'google/gemini-2.5-pro',
    'meta-llama/llama-4-maverick',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'qwen/qwen3-32b',
  ],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  custom: [],
};

// Merge NVIDIA display labels after NVIDIA_MODELS is initialized (declared above).
Object.assign(MODEL_LABELS, Object.fromEntries(NVIDIA_MODELS.map((m) => [m.id, m.label])));

export const PROVIDER_NEEDS_KEY: Record<ProviderId, boolean> = {
  zai: false,
  zai_api: true,
  /** NVIDIA NIM uses the server-side NIM key by default; pasting your own overrides it. */
  nvidia: false,
  openai: true,
  anthropic: true,
  openrouter: true,
  groq: true,
  deepseek: true,
  custom: true,
};
