import { S } from '@/settings/store';
import { sysPrompt } from './prompt';
import type { ChatMessage } from './types';

/**
 * Calling provider APIs straight from the browser, with the key sitting in localStorage.
 *
 * This is what the prototype did by default and it is not safe: any XSS, any malicious
 * extension, any shared device walks off with the key, and the key is visible in devtools
 * to anyone the screen is shared with. It exists here only so a solo developer can poke at
 * a provider without running the backend.
 *
 * Guarded twice: the setting is off by default, and it refuses to run on any origin that
 * is not localhost — so a deployed build can never take this path even if the flag leaks
 * into someone's saved settings.
 */
export function directAllowed(): boolean {
  if (!S.devDirectKeys) return false;
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function assertDirectAllowed(): void {
  if (S.devDirectKeys && !directAllowed()) {
    throw new Error('direct provider calls are localhost-only; use the backend proxy');
  }
  if (!directAllowed()) {
    throw new Error('backend is off and direct calls are disabled — sign in, or enable dev direct keys on localhost');
  }
}

const OPENAI_COMPAT: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  xai: 'https://api.x.ai/v1',
  deepseek: 'https://api.deepseek.com',
  openrouter: 'https://openrouter.ai/api/v1',
};

async function jsonOrThrow(r: Response): Promise<Record<string, any>> {
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (!r.ok) throw new Error(j.error?.message ?? `HTTP ${r.status}`);
  return j;
}

export async function callDirect(history: ChatMessage[]): Promise<string> {
  assertDirectAllowed();

  const p = S.provider;
  const model = S.models[p];
  const key = S.keys[p];
  if (!key) throw new Error('no API key — DEBUG CLI → AI');

  if (p === 'anthropic') {
    const j = await jsonOrThrow(
      await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model, max_tokens: 300, temperature: S.temp, top_p: S.topP, top_k: S.topK,
          system: sysPrompt(), messages: history,
        }),
      }),
    );
    return j.content[0].text as string;
  }

  if (p === 'google') {
    const contents = history.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const j = await jsonOrThrow(
      await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: sysPrompt() }] },
          contents,
          generationConfig: { temperature: S.temp, topP: S.topP, topK: S.topK },
        }),
      }),
    );
    return j.candidates[0].content.parts[0].text as string;
  }

  const base = OPENAI_COMPAT[p];
  if (!base) throw new Error(`provider ${p} has no direct route`);
  /**
   * A reasoning model on this route rejects `max_tokens` outright and accepts no sampling
   * parameters, so the two dialects cannot share one body. `reasoning_effort: 'none'` is
   * what keeps a 300-token cap meaningful: thinking tokens count against it, and a model
   * left thinking spends the whole budget and returns an empty string.
   *
   * The server decides this per model row (`models.param_style`, migration 018). Here there
   * is no row to read — this path exists only so a developer can poke at a provider from
   * localhost with their own key — so the model id is all there is to go on.
   */
  const reasoning = /^(gpt-[5-9]|o[1-9])/.test(model);
  const budget = reasoning
    ? { max_completion_tokens: 300, reasoning_effort: 'none' }
    : { max_tokens: 300, temperature: S.temp, top_p: S.topP };
  const j = await jsonOrThrow(
    await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model, ...budget,
        messages: [{ role: 'system', content: sysPrompt() }, ...history],
      }),
    }),
  );
  return j.choices[0].message.content as string;
}
