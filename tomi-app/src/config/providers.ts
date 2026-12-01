interface ProviderDef {
  name: string;
  tts: boolean;
  voices?: string[];
  model: string;
}

export const PROVIDERS = {
  openai: {
    name: 'OpenAI',
    tts: true,
    voices: ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'],
    model: 'gpt-5.6-luna',
  },
  anthropic: { name: 'Anthropic', tts: false, model: 'claude-sonnet-5' },
  google: {
    name: 'Gemini',
    tts: true,
    voices: ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede'],
    model: 'gemini-2.5-flash',
  },
  xai: { name: 'xAI Grok', tts: false, model: 'grok-4' },
  deepseek: { name: 'DeepSeek', tts: false, model: 'deepseek-chat' },
  openrouter: { name: 'OpenRouter', tts: false, model: 'openai/gpt-5.6-luna' },
} as const satisfies Record<string, ProviderDef>;

export type ProviderKey = keyof typeof PROVIDERS;
export const PROVIDER_KEYS = Object.keys(PROVIDERS) as ProviderKey[];
