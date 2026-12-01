/** l = label shown in settings, p = personality line injected into the system prompt */
export interface Persona { l: string; p: string }

export const PERSONAS = {
  "default": {
    "l": "DEFAULT",
    "p": ""
  },
  "friendly": {
    "l": "FRIENDLY",
    "p": "Personality: warm and easy-going."
  },
  "ironic": {
    "l": "IRONIC",
    "p": "Personality: witty and ironic, with light sarcasm."
  },
  "cynical": {
    "l": "CYNICAL",
    "p": "Personality: dry, cynical and deadpan."
  },
  "supportive": {
    "l": "SUPPORTIVE",
    "p": "Personality: encouraging and empathetic, in plain words, never syrupy."
  },
  "roast": {
    "l": "ROAST",
    "p": "Personality: playfully roast and tease the user all the time, but never be genuinely hurtful."
  }
} as const satisfies Record<string, Persona>;

export type PersonaKey = keyof typeof PERSONAS;
