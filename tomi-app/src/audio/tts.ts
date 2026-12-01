import { S } from '@/settings/store';
import { app } from '@/app/state';
import { estimateSpeechMs } from '@/face/speech-shape';
import { speakMouth, stopMouth, moodFromAffect } from '@/behaviour/speech-channel';
import { PROVIDERS } from '@/config/providers';
import { directAllowed } from '@/ai/direct';
import { ApiError, signedIn } from '@/ai/backend';
import { synthSupported, speakLocal, stopLocal } from './speech-synth';
import { noteSpoken, noteSilenced } from './echo';

let cur: HTMLAudioElement | null = null;
/** object URL behind `cur` — every reply mints one, so it has to be handed back */
let curUrl: string | null = null;

function release(url: string): void {
  if (curUrl !== url) return;
  URL.revokeObjectURL(url);
  curUrl = null;
}

/** settles the promise of the file playing now; a paused element fires no `ended` */
let curDone: (() => void) | null = null;
/** bumped by `stopAudio`: a speech queue opened before it has been interrupted for good */
let epoch = 0;

/** Silences whatever is playing without ending an open speech queue. */
function halt(): void {
  if (cur) {
    cur.pause();
    cur = null;
  }
  if (curUrl) release(curUrl);
  curDone?.();
  curDone = null;
  stopLocal(); // barge-in has to silence the browser synthesiser too, not just a file
  app.speaking = false;
  stopMouth('tts');
}

export function stopAudio(): void {
  epoch++;
  noteSilenced();
  halt();
}

/**
 * Resolves when the file has played out or was cut off. `estMs` is the fallback length for
 * the mouth, used only if the file reports no duration.
 */
function playBlob(b: Blob, estMs: number): Promise<void> {
  halt();
  const url = URL.createObjectURL(b);
  const a = new Audio(url);
  cur = a;
  curUrl = url;
  app.speaking = true;
  let settle = (): void => {};
  const ended = new Promise<void>((res) => (settle = res));
  curDone = settle;
  const done = () => {
    if (cur === a) {
      cur = null;
      curDone = null;
    }
    app.speaking = false;
    release(url);
    stopMouth('tts');
    settle();
  };
  a.onended = done;
  a.onerror = done;
  /*
   * The mouth starts when playback actually starts, and it is given the utterance's real
   * remaining length.
   *
   * This is the one caller with a true duration: the server hands back a whole file, so
   * `duration` is exact and free, and the mouth stops when the voice does instead of guessing.
   * It is `onplaying` rather than `play` because `duration` is NaN until the metadata lands,
   * and it re-arms after a stall with what is *left* rather than the whole file.
   *
   * It syncs to the **boundaries** of the line, deliberately not to its phonemes: there is no
   * viseme stream on this path and no FFT (the reply audio is a plain `Audio` element), and a
   * bad lip-sync reads worse than an honest mouth with a mood behind it.
   */
  a.onplaying = () => {
    const d = a.duration;
    const left = Number.isFinite(d) && d > 0 ? (d - a.currentTime) * 1000 : estMs;
    speakMouth({ ms: left, ...moodFromAffect(), tag: 'tts' });
  };
  a.play().catch(done);
  return ended;
}


/** Gemini returns raw PCM; browsers won't play it without a WAV header. */
function pcmToWav(b64: string, rate: number): Blob {
  const bin = atob(b64);
  const n = bin.length;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const ws = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ws(36, 'data');
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, bin.charCodeAt(i));
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Two ways to be heard, the same shape as the two ways to hear (see stt.ts).
 *
 * `browser` is the platform synthesiser: free, offline, no account, mediocre. `server` is
 * a real TTS model through our backend, billed like every other paid call. `auto` prefers
 * the free one — a voice that quietly spends a balance is not a feature.
 *
 * The paid path goes through the backend because a provider key cannot live in a page.
 * It used to be called from the browser, which is why voice was gated to localhost and, in
 * production, simply did not exist. The direct branch below survives only for local
 * development against a developer's own key.
 */
export function ttsEngine(): 'browser' | 'server' | null {
  const browserOk = synthSupported();
  // through the backend the provider is the server's business, not the page's; the direct
  // path is the only one where the client's own provider has to support speech
  const serverOk = (S.useBackend && signedIn()) || (directAllowed() && PROVIDERS[S.provider].tts);
  if (S.ttsEngine === 'browser') return browserOk ? 'browser' : null;
  if (S.ttsEngine === 'server') return serverOk ? 'server' : null;
  return browserOk ? 'browser' : serverOk ? 'server' : null;
}

export const ttsAvailable = (): boolean => ttsEngine() !== null;

export async function speak(text: string): Promise<void> {
  const engine = ttsEngine();
  if (!engine) throw new ApiError('voice needs an account', 401);
  noteSpoken(text);
  if (engine === 'browser') {
    stopAudio();
    return speakLocal(text);
  }
  const b = await fetchVoice(text);
  stopAudio();
  void playBlob(b, estimateSpeechMs(text));
}

export interface SpeechQueue {
  /** queue one more piece of the reply; ignored once closed or interrupted */
  say(text: string): void;
  /** nothing more is coming: the voice ends with the last queued piece */
  close(): void;
}

/**
 * A reply spoken while it is still arriving, piece by piece, each after the one before.
 * `stopAudio()` (barge-in, a new message) ends it for good: later pieces are dropped. Between
 * pieces `app.speaking` stays up, so a barge-in in the gap still reaches `stopAudio()`.
 * A server piece is fetched as soon as it is queued, so it is ready when its turn comes.
 */
export function openSpeech(onError: (e: Error) => void): SpeechQueue {
  const mine = epoch;
  const engine = ttsEngine();
  const queue: { text: string; audio: Promise<Blob> | null }[] = [];
  let open = true;
  let running = false;
  const live = (): boolean => epoch === mine;

  const pump = async (): Promise<void> => {
    running = true;
    try {
      while (live() && queue.length) {
        const line = queue.shift()!;
        app.speaking = true;
        if (line.audio) {
          const b = await line.audio;
          if (!live()) break;
          await playBlob(b, estimateSpeechMs(line.text));
        } else {
          await speakLocal(line.text);
        }
        if (live() && open) app.speaking = true;
      }
    } catch (e) {
      if (live()) {
        stopAudio();
        onError(e as Error);
      }
    } finally {
      running = false;
      if (live() && !open && !queue.length) app.speaking = false;
    }
  };

  return {
    say(text) {
      const t = text.trim();
      if (!t || !open || !live() || !engine) return;
      noteSpoken(t);
      const audio = engine === 'server' ? fetchVoice(t) : null;
      audio?.catch(() => {}); // surfaces in `pump`; this only keeps an abandoned one quiet
      queue.push({ text: t, audio });
      if (!running) void pump();
    },
    close() {
      open = false;
      if (!running && live()) app.speaking = false;
    },
  };
}

async function fetchVoice(text: string): Promise<Blob> {
  if (S.useBackend && signedIn()) {
    const base = S.backendUrl.replace(/\/$/, '');
    const r = await fetch(`${base}/api/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${S.authToken}` },
      body: JSON.stringify({ text, voice: S.voices.openai || undefined }),
    });
    if (!r.ok) {
      // The code, not just the status: a 503 feature_unavailable (no voice model switched on)
      // and a disabled account need different sentences, which the status alone cannot tell.
      const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
      throw new ApiError(j.error ?? `HTTP ${r.status}`, r.status, typeof j.code === 'string' ? j.code : '');
    }
    return r.blob();
  }

  if (!directAllowed()) {
    throw new ApiError('voice needs an account', 401);
  }

  if (S.provider === 'openai') {
    const r = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${S.keys.openai}` },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: S.voices.openai || 'nova', input: text }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.blob();
  }

  if (S.provider === 'google') {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${S.keys.google}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: S.voices.google || 'Kore' } } },
          },
        }),
      },
    );
    const j = (await r.json()) as any;
    if (!r.ok) throw new Error(j.error?.message ?? `HTTP ${r.status}`);
    const pcm = j.candidates[0].content.parts[0].inlineData.data as string;
    return pcmToWav(pcm, 24000);
  }

  throw new Error(`no voice for ${S.provider}`);
}
