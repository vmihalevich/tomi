import { z } from 'zod';

/**
 * What is left of Tomi's mood from an earlier conversation. The client keeps it
 * (tomi-app/src/behaviour/day-mood.ts) and sends it while it lasts; the server only phrases it.
 */
export const MoodSchema = z.object({
  cause: z.enum(['rude', 'praise', 'sad', 'glad']),
  /** 0..1, what is left of it now */
  strength: z.number().finite().min(0).max(1),
  ago_min: z.number().int().min(0).max(2880),
});
export type Mood = z.infer<typeof MoodSchema>;

const FELT: Record<Mood['cause'], string> = {
  rude: 'a little stung by something rude they said',
  praise: 'quietly pleased by something kind they said',
  sad: 'still thinking of the hard time they told you about',
  glad: 'still in a good mood from their good news',
};
const MIN_STRENGTH = 0.2;

/** One line on the first turn of a conversation, only while the feeling lasts. */
export function moodLine(m: Mood | null | undefined): string | null {
  if (!m || m.strength < MIN_STRENGTH) return null;
  return `Left over from earlier: you are ${FELT[m.cause]}. It may tint your first words; no reproach, no explaining unless asked, and it passes as you talk.`;
}
