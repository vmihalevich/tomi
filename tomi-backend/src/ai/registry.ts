import { config } from '../config.js';

/**
 * Which providers this server can talk to, and what each of them can be asked to do.
 *
 * WHY THIS FILE EXISTS. Adding a model used to mean writing a migration: the `models`
 * table is the single source of truth for what runs where, and nothing could put a row in
 * it but SQL. So an operator with an OpenRouter key and a model in mind had to open a
 * text editor, and the panel that shows every other number about the system could not
 * answer the one question it was most often asked — which provider is serving chat, and
 * is its key even set. This table is what the panel reads to answer both.
 *
 * WHAT IT IS AND IS NOT. It describes the *dialects this code implements*, not a catalogue
 * of the market. Whether a given model exists, what it is called and what it costs are the
 * operator's business and live in the row they add. What this file knows is narrower and
 * harder: which wire format a provider speaks, and therefore which roles it can be given
 * without something silently returning nonsense.
 *
 *   chat       needs a dialect written out in providers.ts. Three exist: anthropic,
 *              google, and the OpenAI chat-completions shape that xAI, DeepSeek and
 *              OpenRouter also speak. A provider with no `chatDialect` cannot serve chat,
 *              and the panel will not offer it.
 *   embedding  needs OpenAI's `/v1/embeddings` shape and a vector of exactly 1536 numbers,
 *              because that width is in the schema. Any provider can be pointed at it
 *              through `base_url`; embeddings.ts checks the width it gets back rather than
 *              trusting the row, because a 3072-wide vector fails at the INSERT with a
 *              message about a column.
 *   stt / tts  need OpenAI's `/audio/transcriptions` and `/audio/speech` shapes, which is
 *              what every speech API worth using speaks. ElevenLabs is the exception and
 *              routes/voice.ts carries its dialect in a branch of its own.
 *
 * `kinds` is therefore advice about what is sensible, and the only hard gate is chat.
 * The alternative — refusing anything not in a hard-coded list — is how this table would
 * become the thing an operator has to edit instead of the migration they used to.
 */
export interface ProviderInfo {
  /** what the panel shows; the id is what `models.provider` and `config.keys` use */
  label: string;
  /** the roles this provider is known to serve out of the box */
  kinds: readonly ('chat' | 'embedding' | 'stt' | 'tts')[];
  /** null when this code has no chat dialect for it — chat is then refused, not guessed */
  chatDialect: 'anthropic' | 'google' | 'openai' | null;
  /**
   * True when a row for this provider is useless without `base_url`. Groq and ElevenLabs
   * are OpenAI-shaped but do not live at OpenAI's address, and `local` is whatever box the
   * operator points it at.
   */
  needsBaseUrl: boolean;
  /** `local` is on the network and is not being paid, so it needs no key */
  keyless: boolean;
  /** where the operator checks the price and the model id, shown beside the row */
  docs: string;
}

export const PROVIDERS: Record<string, ProviderInfo> = {
  openai: {
    label: 'OpenAI',
    kinds: ['chat', 'embedding', 'stt', 'tts'],
    chatDialect: 'openai',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://platform.openai.com/docs/pricing',
  },
  anthropic: {
    label: 'Anthropic',
    kinds: ['chat'],
    chatDialect: 'anthropic',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
  google: {
    label: 'Google',
    kinds: ['chat'],
    chatDialect: 'google',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://ai.google.dev/pricing',
  },
  xai: {
    label: 'xAI',
    kinds: ['chat'],
    chatDialect: 'openai',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://docs.x.ai/docs/models',
  },
  deepseek: {
    label: 'DeepSeek',
    kinds: ['chat'],
    chatDialect: 'openai',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://api-docs.deepseek.com/quick_start/pricing',
  },
  openrouter: {
    label: 'OpenRouter',
    kinds: ['chat'],
    chatDialect: 'openai',
    needsBaseUrl: false,
    keyless: false,
    docs: 'https://openrouter.ai/models',
  },
  groq: {
    label: 'Groq',
    kinds: ['stt'],
    chatDialect: null,
    needsBaseUrl: true,
    keyless: false,
    docs: 'https://groq.com/pricing',
  },
  elevenlabs: {
    label: 'ElevenLabs',
    kinds: ['tts'],
    chatDialect: null,
    needsBaseUrl: true,
    keyless: false,
    docs: 'https://elevenlabs.io/pricing',
  },
  local: {
    label: 'Local / self-hosted',
    kinds: ['stt', 'tts'],
    chatDialect: null,
    needsBaseUrl: true,
    keyless: true,
    docs: '',
  },
};

/**
 * Every provider, with whether its key is actually present in this process.
 *
 * The key itself never leaves config.ts — not a prefix, not a length, not a masked tail.
 * The panel needs one bit and gets one bit: an enabled model whose provider has no key
 * answers every user with "the model is unavailable right now", and knowing which of the
 * eight is the empty one is the whole of what an operator is trying to find out.
 */
export function providerStatus(): (ProviderInfo & { id: string; hasKey: boolean })[] {
  return Object.entries(PROVIDERS).map(([id, p]) => ({
    ...p,
    id,
    hasKey: p.keyless || Boolean(config.keys[id]),
  }));
}
