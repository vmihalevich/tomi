import type { EmotionName } from '@/face/emotion-families';

/** Only where the code name does not read as a word; the rest show the name itself. */
export default {
  PAYDAY: 'payday',
  TONGUE_OUT: 'teasing',
  MINDBLOWN: 'mind blown',
  EYEROLL: 'eye roll',
  PRESNEEZE: 'ah… ah…',
  HIT: 'ouch',
} satisfies Partial<Record<EmotionName, string>>;
