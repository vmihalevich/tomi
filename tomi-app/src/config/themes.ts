export interface RGB { r: number; g: number; b: number; hex: string }

export function hex2rgb(h: string): RGB {
  return {
    r: parseInt(h.slice(1, 3), 16),
    g: parseInt(h.slice(3, 5), 16),
    b: parseInt(h.slice(5, 7), 16),
    hex: h,
  };
}

/** rgba() string from an RGB + alpha */
export const C = (o: RGB, a: number): string => `rgba(${o.r},${o.g},${o.b},${a})`;

export const THEMES = {
  "NEON": [
    "#35f2d3",
    "#ff6b9d"
  ],
  "AMBER": [
    "#ffb648",
    "#ff6a4d"
  ],
  "MATRIX": [
    "#45ff70",
    "#b9ffce"
  ],
  "ICE": [
    "#d8edf6",
    "#6fb7ff"
  ],
  "SAKURA": [
    "#ff8fb3",
    "#35f2d3"
  ],
  "COBALT": [
    "#4d7dff",
    "#9dd6ff"
  ],
  "CRIMSON": [
    "#ff3355",
    "#ffd24d"
  ],
  "SKY": [
    "#4dd2ff",
    "#ff6b9d"
  ],
  "VIOLET": [
    "#b06bff",
    "#35f2d3"
  ]
} as const satisfies Record<string, readonly [string, string]>;

export type ThemeKey = keyof typeof THEMES;

export const GOLD = '#ffd24d';
export const DROP = '#7fd6ff';
/**
 * The one colour that is allowed to ignore the theme: something is wrong and time matters.
 *
 * Published here beside GOLD and DROP rather than typed at the call site, because it was
 * `'#ff4d4d'` inline in the battery widget and would have been a second, slightly different
 * red the next time anything needed to look urgent. A theme's own accent cannot do this job:
 * half the themes accent in teal or violet, and "your battery is about to die" rendered in
 * violet is decoration.
 */
export const ALARM = '#ff4d4d';

/** per-emotion glow tint; null = follow theme main colour */
export const EMO_GLOW: Record<string, string | null> = {
  "NEUTRAL": null,
  "CALM": null,
  "MELLOW": null,
  "SOFT": null,
  "HAPPY": "#ffd24d",
  "LAUGHING": "#ffb648",
  "EXCITED": "#ffd24d",
  "LOVE": "#ff6b9d",
  "SURPRISED": "#6fd9ff",
  "THINKING": "#6fb7ff",
  "SMUG": "#9dff6b",
  "SKEPTICAL": "#8fa3ad",
  "SHY": "#ff8fb3",
  "WINK": "#ff8fb3",
  "SAD": "#4a7dff",
  "CRYING": "#4a7dff",
  "SCARED": "#b06bff",
  "ANGRY": "#ff3b3b",
  "DIZZY": "#d06bff",
  "SLEEPY": "#7f8cff",
  "SLEEPING": "#5f6cff",
  "BORED": "#8fa3ad",
  "CONFUSED": "#6fb7ff",
  "SMILE": "#ffd24d",
  "CONTENT": "#7fe3c0",
  "PROUD": "#ffd24d",
  "CURIOUS": "#6fd9ff",
  "PLEADING": "#b0a4ff",
  "DETERMINED": "#ff9d4d",
  "ANNOYED": "#8fa3ad",
  "GRUMPY": "#c56b4d",
  "WORRIED": "#7f9cff",
  "ECSTATIC": "#ffd24d",
  "GIGGLING": "#ffc04d",
  "RELIEVED": "#7fe3c0",
  "TIRED": "#8f9cb3",
  "FOCUSED": "#6fb7ff",
  "SUSPICIOUS": "#8fa3ad",
  "MISCHIEVOUS": "#9dff6b",
  "NERVOUS": "#e8d24d",
  "DREAMY": "#d0a4ff",
  "AMAZED": "#6fd9ff",
  "CHEERFUL": "#ffd24d",
  "TRIUMPHANT": "#ffd24d",
  "PLAYFUL": "#9dff6b",
  "FLIRTY": "#ff6b9d",
  "STUNNED": "#6fd9ff",
  "PENSIVE": "#6fb7ff",
  "MELANCHOLY": "#5f7cd0",
  "SOBBING": "#4a7dff",
  "TERRIFIED": "#b06bff",
  "FURIOUS": "#ff2b2b",
  "SNOOZY": "#7f8cff",
  "YAWNING": "#7f8cff",
  "COUGHING": "#a3b3a8",
  "COLD": "#7fd6ff",
  "HOT": "#ff6a4d",
  "SICK": "#9dd06b",
  "NAUSEOUS": "#9dd06b",
  "SINGING": "#ff8fb3",
  "EATING": "#ffd24d",
  "CODING": "#45ff70",
  "SHOOTING": "#ffd24d",
  "HIT": "#ff4d4d",
  "PARTY": "#ff4dff",
  "VIBING": "#b0a4ff"
};
