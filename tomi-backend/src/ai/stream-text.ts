/**
 * The reply's `text` out of a protocol response that is still arriving, for streaming.
 *
 * Only the leading `{"text":"…` is read: the template puts `text` first, so the words can be on
 * screen while the model is still writing emotions and the rest. Anything else (text not first,
 * `"text":null`, not JSON at all) is null, and the client waits for the final reply instead.
 * The snapshot is decoded JSON, cut before an escape that has not fully arrived yet, and capped
 * like ai/reply.ts so it never shows more than the final reply will.
 */
const MAX_REPLY_CHARS = 300;
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

export function partialReplyText(raw: string): string | null {
  const head = /^\s*(?:```(?:json)?\s*)?\{\s*(?:"face"\s*:\s*"[A-Za-z_]*"\s*,\s*)?"text"\s*:\s*"/i.exec(raw);
  if (!head) return null;
  let out = '';
  for (let i = head[0].length; i < raw.length && out.length < MAX_REPLY_CHARS; i++) {
    const c = raw[i];
    if (c === '"') break;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = raw[i + 1];
    if (e === undefined) break;
    if (e === 'u') {
      const hex = raw.slice(i + 2, i + 6);
      if (!/^[0-9a-f]{4}$/i.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
    } else {
      out += ESCAPES[e] ?? e;
      i += 1;
    }
  }
  out = out.slice(0, MAX_REPLY_CHARS);
  // half a surrogate pair renders as a box until its other half arrives
  if (/[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
  return out;
}

/**
 * The first emotion's name, as soon as the model has written it whole, so the face can change
 * before the reply is done. Not validated here: the client checks it against its catalogue,
 * exactly as it checks the final reply.
 */
export function partialReplyMood(raw: string): string | null {
  const m = /^\s*(?:```(?:json)?\s*)?\{\s*"face"\s*:\s*"([A-Za-z_]{2,40})"/i.exec(raw)
    ?? /"emotions"\s*:\s*\[\s*\{[^}]*?"name"\s*:\s*"([A-Za-z_]{2,40})"/.exec(raw);
  return m ? m[1].toUpperCase() : null;
}
