import type { ChatMessage, ImagePart } from './providers.js';

/**
 * A camera frame with the user's turn.
 *
 * The frame rides on the last user message only: the cached prefix (system, history) stays
 * byte-identical, and the transcript stores the text alone, so a frame is never kept.
 */

/** ~512 px JPEG from the client is 30-80 KB of base64; the cap keeps a raw photo out */
export const MAX_IMAGE_B64 = 200_000;

/**
 * Worst-case input tokens one frame can cost, fixed rather than measured: OpenAI `detail: low`
 * is 85 on full-size models but ~2833 on the mini family's multiplier, Anthropic ~350 at
 * 512 px, Gemini 258. The reservation takes the largest; settle charges what was reported.
 */
export const VISION_IMAGE_TOKENS = 3000;

export function attachImage(messages: ChatMessage[], image: ImagePart): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    messages[i] = { ...messages[i], image };
    return true;
  }
  return false;
}
