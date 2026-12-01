import { S } from '@/settings/store';
import { ApiError } from '@/ai/backend';

/**
 * Paid transcription: a finished WAV goes to our backend, which bills it like any other
 * model call. See routes/voice.ts — duration is read from the file header rather than
 * trusted from the request, because that is what the provider will charge for.
 */

// segments are sent strictly in order — two answers arriving swapped would read as a
// conversation with itself
let chain: Promise<void> = Promise.resolve();

async function post(
  wav: Blob,
  onText: (text: string) => void,
  onErr?: (e: ApiError) => void,
): Promise<void> {
  const base = S.backendUrl.replace(/\/$/, '');
  let r: Response;
  try {
    r = await fetch(`${base}/api/stt`, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        authorization: `Bearer ${S.authToken}`,
        'x-stt-lang': S.lang.slice(0, 2),
      },
      body: wav,
    });
  } catch (e) {
    onErr?.(new ApiError((e as Error).message, 0));
    return;
  }

  const j = (await r.json().catch(() => ({}))) as { text?: string; error?: string; code?: string };
  if (!r.ok) {
    // same reason as in tts.ts: the status cannot tell a spent month from a paused service,
    // and the code is the only field that survives translation
    onErr?.(new ApiError(j.error ?? `HTTP ${r.status}`, r.status, typeof j.code === 'string' ? j.code : ''));
    return;
  }
  const text = (j.text ?? '').trim();
  if (text) onText(text);
}

export function transcribeInOrder(
  wav: Blob,
  onText: (text: string) => void,
  onErr?: (e: ApiError) => void,
): void {
  chain = chain.then(() => post(wav, onText, onErr));
}
