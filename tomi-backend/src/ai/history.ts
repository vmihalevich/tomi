/**
 * The server's guard on how much conversation reaches the provider.
 *
 * The client is the primary chunker (tomi-app/src/ai/history-window.ts): it keeps a window
 * whose start moves in jumps so the prefix stays cacheable, and it sizes that window from the
 * limits the server advertises in every chat reply. This guard only catches a client that
 * sends more (an old build, a changed env): it drops the oldest turns instead of refusing the
 * conversation, and always keeps the newest message.
 */

export interface HistoryLimits {
  /** most messages the provider sees */
  maxMessages: number;
  /** most characters of conversation the provider sees */
  maxChars: number;
}

export interface Fitted<M> {
  messages: M[];
  /** how many of the oldest messages were left out */
  dropped: number;
}

export function fitHistory<M extends { role: string; content: string }>(messages: M[], lim: HistoryLimits): Fitted<M> {
  let start = Math.max(0, messages.length - Math.max(1, lim.maxMessages));
  let chars = 0;
  for (let i = start; i < messages.length; i++) chars += messages[i].content.length;
  while (start < messages.length - 1 && chars > lim.maxChars) {
    chars -= messages[start].content.length;
    start++;
  }
  // providers want the conversation to open on a user turn; a leading assistant turn is still
  // accepted when it is all that is left of the front (tidyTurns gives it a fixed user turn)
  while (start > 0 && start < messages.length - 1 && messages[start].role !== 'user') start++;
  return { messages: start ? messages.slice(start) : messages, dropped: start };
}
