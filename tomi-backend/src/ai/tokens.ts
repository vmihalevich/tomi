/**
 * One definition of "how big is this prompt", shared by the reservation and by the
 * fallback token estimate.
 *
 * They used to be two different numbers. The reservation summed `content.length`; the
 * fallback counted `JSON.stringify(messages)`, which adds role names, braces, quotes and
 * escaping. So the number a call was charged could exceed the number reserved for that same
 * call — one of the two ways a request ended up costing more than its reservation, which
 * the non-negative balance CHECK then turned into a failed settle and a free call.
 *
 * Keep both sides on this function. If the measurement has to change, it changes once.
 */
export function promptChars(system: string, messages: { content: string; toolCalls?: unknown[] }[]): number {
  // A tool-loop assistant turn is mostly its calls; plain turns never carry any. `rawArgs`
  // is the same arguments a second time, kept only for echoing — counting it would double them.
  return system.length + messages.reduce(
    (n, m) => n + m.content.length +
      (m.toolCalls?.length ? JSON.stringify(m.toolCalls, (k, v) => (k === 'rawArgs' ? undefined : v)).length : 0), 0);
}

/**
 * Characters per token when no measurement is available.
 *
 * Two, not three. Three is right for English and wrong for every language this app is
 * translated into: Cyrillic sits near two, CJK near one. The cost of overshooting is a
 * refund a second later; the cost of undershooting is a call somebody else pays for.
 */
export const DEFAULT_CHARS_PER_TOKEN = 2;

/** `charsPerToken` comes from the model row; NUMERIC arrives from pg as a string. */
export function estimateTokens(chars: number, charsPerToken: number | string | null | undefined): number {
  const ratio = Number(charsPerToken);
  return Math.ceil(chars / (ratio > 0 ? ratio : DEFAULT_CHARS_PER_TOKEN));
}
