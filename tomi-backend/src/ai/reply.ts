/**
 * The model answers in the strict-JSON protocol the client defines: text plus emotions,
 * scene, sound, settings and a `remember` field. Only the text belongs in the conversation
 * log — the rest are display instructions that were already carried out by the time this
 * runs, and storing them would make every future summary pay tokens to read stage
 * directions.
 *
 * This mirrors the parsing rules in tomi-app/src/ai/protocol.ts. It deliberately does NOT
 * validate emotions or scenes: that is the client's job, and duplicating the catalogues
 * here would give us two lists to keep in sync instead of one.
 */

/** Models keep wrapping JSON in code fences no matter how loudly the prompt says not to. */
function stripFences(raw: string): string {
  return String(raw).trim().replace(/^```(json)?\s*/i, '').replace(/```\s*$/, '').trim();
}

/**
 * The reply as one bare JSON object, whatever the model wrapped around it.
 *
 * Models now and then say the words first and then repeat them inside the object, or answer in
 * plain words. The client would put the debris on the screen, and a history of bare words teaches
 * the model to go on without the object. A reply that already parses is returned byte for byte.
 */
export function mendReplyRaw(raw: string): string {
  const text = stripFences(raw);
  if (!text) return raw;
  const object = (s: string): Record<string, unknown> | null => {
    try {
      const j: unknown = JSON.parse(s);
      return typeof j === 'object' && j !== null && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  if (object(text)) return raw;
  const end = text.lastIndexOf('}') + 1;
  for (let at = text.search(/\{\s*"/), n = 0; at >= 0 && at < end && n < 8; n++) {
    const j = object(text.slice(at, end));
    if (j) {
      if (j.text === undefined) j.text = text.slice(0, at).trim() || null;
      return JSON.stringify(j);
    }
    const next = text.slice(at + 1).search(/\{\s*"/);
    at = next < 0 ? -1 : at + 1 + next;
  }
  // a cut or half-written object is the client's to mend: it knows every key
  return /[{}]|"\s*,\s*"/.test(text) ? raw : JSON.stringify({ text });
}

/**
 * Matches the cap in the client's parseReply. The two have to agree: the log should hold
 * what the user actually saw, not what the model emitted before the UI truncated it.
 */
const MAX_REPLY_CHARS = 300;

/**
 * Pull the human-readable reply out of a protocol response.
 *
 * A response that is not JSON at all degrades to its own text, for the same reason the
 * client does it: a weaker model that ignores the protocol should still hold a conversation.
 */
export function replyText(raw: string): string {
  const text = stripFences(raw);

  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return text.slice(0, MAX_REPLY_CHARS);
  }
  if (typeof j !== 'object' || j === null) return text.slice(0, MAX_REPLY_CHARS);

  const t = (j as Record<string, unknown>).text;
  // an explicit null means "say nothing" — an emotion-only turn, not a parse failure
  if (t === null) return '';
  return String(t ?? '').slice(0, MAX_REPLY_CHARS);
}
