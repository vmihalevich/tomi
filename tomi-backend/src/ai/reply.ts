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
