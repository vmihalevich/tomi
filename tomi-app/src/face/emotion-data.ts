import type { EmotionDef, FaceParams, MouthParams } from './types';

export const EYE_DX = 56;

export const BASE: FaceParams = {
  "eyeW": 84,
  "eyeH": 84,
  "eyeR": 22,
  "rot": 0,
  "lidT": 0.06,
  "lidB": 0,
  "lidA": 0,
  "cres": 0,
  "browY": -64,
  "browA": 0,
  "browOp": 0.85,
  "heart": 0,
  "star": 0,
  "cross": 0,
  "blush": 0,
  "shake": 0
};

export const MBASE: MouthParams = {
  "mW": 30,
  "mCurve": 7,
  "mOpen": 7,
  "mY": 0,
  "mSkew": 0
};

export const GBASE = { gbx: 0, gby: 0 };

export const EMOTIONS: Record<string, EmotionDef> = {
  "NEUTRAL": {},
  "CALM": {
    "base": {
      "lidT": 0.22,
      "mCurve": 10,
      "mW": 26,
      "browY": -64
    }
  },
  "MELLOW": {
    "base": {
      "gbx": -4,
      "mCurve": 4,
      "mW": 24,
      "lidT": 0.14
    }
  },
  "SOFT": {
    "base": {
      "cres": 0.15,
      "mCurve": 14,
      "mW": 30,
      "blush": 0.15
    },
    "L": {
      "rot": 3
    },
    "R": {
      "rot": -3
    }
  },
  "HAPPY": {
    "base": {
      "cres": 0.55,
      "mCurve": 26,
      "mW": 46,
      "blush": 0.55,
      "browY": -72
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    }
  },
  "LAUGHING": {
    "base": {
      "cres": 0.85,
      "mW": 40,
      "mOpen": 22,
      "mCurve": 6,
      "blush": 0.4,
      "browY": -74,
      "shake": 0.08
    },
    "L": {
      "rot": 6
    },
    "R": {
      "rot": -6
    }
  },
  "EXCITED": {
    "base": {
      "star": 1,
      "mCurve": 24,
      "mW": 44,
      "blush": 0.5,
      "browOp": 0
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    },
    "fx": "sparkle"
  },
  "LOVE": {
    "base": {
      "heart": 1,
      "mCurve": 22,
      "mW": 40,
      "blush": 0.8,
      "browOp": 0
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    },
    "fx": "hearts"
  },
  "SURPRISED": {
    "base": {
      "eyeW": 92,
      "eyeH": 98,
      "eyeR": 30,
      "lidT": 0,
      "mW": 20,
      "mOpen": 28,
      "mCurve": 0,
      "browY": -88
    }
  },
  "THINKING": {
    "base": {
      "gbx": 9,
      "gby": -7,
      "mW": 22,
      "mCurve": 2,
      "mOpen": 6,
      "mY": 5
    },
    "L": {
      "browY": -78
    },
    "R": {
      "lidT": 0.18
    },
    "fx": "dots"
  },
  "SMUG": {
    "base": {
      "mSkew": 1,
      "mCurve": 9,
      "mW": 36
    },
    "L": {
      "lidT": 0.42,
      "browA": -8
    },
    "R": {
      "lidT": 0.1,
      "browY": -74
    }
  },
  "SKEPTICAL": {
    "base": {
      "mCurve": -5,
      "mW": 32,
      "mY": 3
    },
    "L": {
      "lidT": 0.12,
      "browY": -76
    },
    "R": {
      "lidT": 0.5,
      "browA": -9
    }
  },
  "SHY": {
    "base": {
      "gbx": -6,
      "gby": 9,
      "lidT": 0.28,
      "blush": 0.95,
      "mW": 26,
      "mCurve": 9,
      "mSkew": 0.4,
      "browY": -58
    }
  },
  "WINK": {
    "base": {
      "mCurve": 20,
      "mW": 42,
      "blush": 0.35
    },
    "R": {
      "lidT": 0.96
    }
  },
  "SAD": {
    "base": {
      "lidT": 0.45,
      "mCurve": -20,
      "mOpen": 7,
      "mW": 32,
      "browY": -54
    },
    "L": {
      "browA": -14
    },
    "R": {
      "browA": 14
    }
  },
  "CRYING": {
    "base": {
      "lidT": 0.55,
      "mCurve": -16,
      "mOpen": 13,
      "mW": 28,
      "browY": -52
    },
    "L": {
      "browA": -16
    },
    "R": {
      "browA": 16
    },
    "fx": "tears"
  },
  "SCARED": {
    "base": {
      "eyeW": 58,
      "eyeH": 62,
      "lidT": 0,
      "mW": 20,
      "mOpen": 13,
      "browY": -82,
      "shake": 0.22
    },
    "fx": "sweat"
  },
  "ANGRY": {
    "base": {
      "lidT": 0.42,
      "mCurve": -10,
      "mOpen": 6,
      "mW": 28,
      "browY": -46,
      "browOp": 1,
      "shake": 0.14
    },
    "L": {
      "browA": 18,
      "lidA": 15,
      "rot": -3
    },
    "R": {
      "browA": -18,
      "lidA": -15,
      "rot": 3
    }
  },
  "DIZZY": {
    "base": {
      "cross": 1,
      "mW": 22,
      "mOpen": 9,
      "mCurve": -2,
      "browOp": 0,
      "shake": 0.1
    }
  },
  "SLEEPY": {
    "base": {
      "lidT": 0.62,
      "mOpen": 5,
      "mW": 24,
      "mCurve": 4,
      "browY": -50
    }
  },
  "SLEEPING": {
    "base": {
      "lidT": 0.94,
      "browOp": 0,
      "mW": 20,
      "mOpen": 5,
      "mCurve": 3,
      "gby": 3
    },
    "fx": "zzz"
  },
  "BORED": {
    "base": {
      "lidT": 0.52,
      "gbx": -9,
      "mW": 22,
      "mCurve": -2,
      "browY": -54,
      "browOp": 0.5
    }
  },
  "CONFUSED": {
    "base": {
      "gbx": 7,
      "mW": 22,
      "mCurve": 3,
      "mSkew": 0.6,
      "mY": 4
    },
    "L": {
      "browY": -80,
      "browA": -6
    },
    "R": {
      "lidT": 0.3,
      "browA": 6
    },
    "fx": "dots"
  },
  "SMILE": {
    "base": {
      "cres": 0.22,
      "mCurve": 16,
      "mW": 38,
      "blush": 0.2
    },
    "L": {
      "rot": 4
    },
    "R": {
      "rot": -4
    }
  },
  "CONTENT": {
    "base": {
      "lidT": 0.34,
      "cres": 0.28,
      "mCurve": 13,
      "mW": 34,
      "blush": 0.3,
      "browY": -68
    },
    "L": {
      "rot": 4
    },
    "R": {
      "rot": -4
    }
  },
  "PROUD": {
    "base": {
      "gby": -6,
      "lidT": 0.3,
      "mCurve": 15,
      "mW": 40,
      "mSkew": 0.3,
      "browY": -70
    },
    "L": {
      "rot": 4
    },
    "R": {
      "rot": -4
    }
  },
  "CURIOUS": {
    "base": {
      "gbx": 8,
      "gby": -4,
      "mW": 22,
      "mCurve": 6,
      "mOpen": 8
    },
    "L": {
      "eyeH": 90,
      "browY": -80
    },
    "R": {
      "eyeH": 74,
      "lidT": 0.15
    }
  },
  "PLEADING": {
    "base": {
      "eyeW": 88,
      "eyeH": 92,
      "gby": -8,
      "mW": 22,
      "mCurve": -6,
      "blush": 0.4
    },
    "L": {
      "browA": -12,
      "browY": -78
    },
    "R": {
      "browA": 12,
      "browY": -78
    }
  },
  "DETERMINED": {
    "base": {
      "lidT": 0.28,
      "mCurve": 10,
      "mW": 36,
      "browOp": 1
    },
    "L": {
      "browA": 14,
      "lidA": 8
    },
    "R": {
      "browA": -14,
      "lidA": -8
    }
  },
  "ANNOYED": {
    "base": {
      "lidT": 0.45,
      "mCurve": -6,
      "mW": 32,
      "mY": 3
    },
    "L": {
      "browA": 8
    },
    "R": {
      "browA": -8
    }
  },
  "GRUMPY": {
    "base": {
      "lidT": 0.5,
      "mCurve": -13,
      "mW": 34,
      "browY": -48,
      "browOp": 1
    },
    "L": {
      "browA": 12
    },
    "R": {
      "browA": -12
    }
  },
  "WORRIED": {
    "base": {
      "lidT": 0.18,
      "mCurve": -9,
      "mW": 24,
      "mOpen": 6,
      "gby": -3
    },
    "L": {
      "browA": -10,
      "browY": -74
    },
    "R": {
      "browA": 10,
      "browY": -74
    }
  },
  "ECSTATIC": {
    "base": {
      "cres": 0.75,
      "mW": 48,
      "mOpen": 20,
      "mCurve": 10,
      "blush": 0.6,
      "browY": -78
    },
    "L": {
      "rot": 6
    },
    "R": {
      "rot": -6
    },
    "fx": "sparkle"
  },
  "GIGGLING": {
    "base": {
      "cres": 0.8,
      "mW": 34,
      "mOpen": 14,
      "mCurve": 8,
      "blush": 0.5,
      "shake": 0.06,
      "mSkew": 0.4
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    }
  },
  "RELIEVED": {
    "base": {
      "lidT": 0.4,
      "cres": 0.2,
      "mCurve": 12,
      "mW": 34,
      "browY": -58
    },
    "fx": "sweat"
  },
  "TIRED": {
    "base": {
      "lidT": 0.58,
      "gby": 4,
      "mCurve": -4,
      "mW": 26,
      "browY": -52,
      "browOp": 0.6
    }
  },
  "FOCUSED": {
    "base": {
      "lidT": 0.3,
      "lidB": 0.12,
      "mW": 22,
      "mCurve": 0,
      "mOpen": 5,
      "browY": -58,
      "browOp": 1
    },
    "L": {
      "browA": 6
    },
    "R": {
      "browA": -6
    }
  },
  "SUSPICIOUS": {
    "base": {
      "gbx": -8,
      "mW": 26,
      "mCurve": -4,
      "mSkew": 0.5
    },
    "L": {
      "lidT": 0.25,
      "browY": -70
    },
    "R": {
      "lidT": 0.55,
      "browA": -8
    }
  },
  "MISCHIEVOUS": {
    "base": {
      "mSkew": 0.8,
      "mCurve": 12,
      "mW": 38,
      "cres": 0.15
    },
    "L": {
      "lidT": 0.35,
      "browA": -10
    },
    "R": {
      "browY": -76
    }
  },
  "NERVOUS": {
    "base": {
      "eyeW": 64,
      "eyeH": 70,
      "mW": 30,
      "mCurve": -6,
      "mSkew": 0.6,
      "shake": 0.1,
      "gbx": 5
    },
    "L": {
      "browA": -8,
      "browY": -72
    },
    "R": {
      "browA": 8,
      "browY": -72
    },
    "fx": "sweat"
  },
  "DREAMY": {
    "base": {
      "gby": -9,
      "gbx": 4,
      "lidT": 0.25,
      "mCurve": 14,
      "mW": 30,
      "blush": 0.45
    },
    "fx": "sparkle"
  },
  "AMAZED": {
    "base": {
      "eyeW": 96,
      "eyeH": 96,
      "eyeR": 34,
      "lidT": 0,
      "mW": 26,
      "mOpen": 22,
      "browY": -90,
      "star": 0.45
    }
  },
  "CHEERFUL": {
    "base": {
      "cres": 0.4,
      "mW": 44,
      "mOpen": 16,
      "mCurve": 12,
      "blush": 0.4,
      "browY": -74
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    }
  },
  "TRIUMPHANT": {
    "base": {
      "gby": -7,
      "cres": 0.35,
      "mW": 46,
      "mOpen": 12,
      "mCurve": 14,
      "browY": -72,
      "mSkew": 0.2
    },
    "L": {
      "rot": 5
    },
    "R": {
      "rot": -5
    },
    "fx": "sparkle"
  },
  "PLAYFUL": {
    "base": {
      "mSkew": 0.7,
      "mCurve": 16,
      "mW": 42,
      "mOpen": 10,
      "blush": 0.3
    },
    "L": {
      "cres": 0.5,
      "rot": 6
    },
    "R": {
      "browY": -76,
      "rot": -4
    }
  },
  "FLIRTY": {
    "base": {
      "lidT": 0.32,
      "mSkew": 0.6,
      "mCurve": 14,
      "mW": 36,
      "blush": 0.85,
      "gbx": 4
    },
    "R": {
      "lidT": 0.5
    }
  },
  "STUNNED": {
    "base": {
      "eyeW": 94,
      "eyeH": 94,
      "eyeR": 32,
      "lidT": 0,
      "mW": 16,
      "mOpen": 8,
      "mCurve": 0,
      "browY": -84,
      "browOp": 0.4
    }
  },
  "PENSIVE": {
    "base": {
      "gbx": -8,
      "gby": -6,
      "mW": 24,
      "mCurve": 0,
      "mOpen": 5,
      "browY": -60,
      "lidT": 0.22
    },
    "fx": "dots"
  },
  "MELANCHOLY": {
    "base": {
      "lidT": 0.4,
      "gbx": -7,
      "gby": 5,
      "mCurve": -12,
      "mW": 28,
      "browY": -56
    },
    "L": {
      "browA": -10
    },
    "R": {
      "browA": 10
    }
  },
  "SOBBING": {
    "base": {
      "lidT": 0.6,
      "lidB": 0.25,
      "mCurve": -14,
      "mOpen": 18,
      "mW": 30,
      "browY": -50,
      "shake": 0.08
    },
    "L": {
      "browA": -16
    },
    "R": {
      "browA": 16
    },
    "fx": "tears"
  },
  "TERRIFIED": {
    "base": {
      "eyeW": 46,
      "eyeH": 50,
      "lidT": 0,
      "mW": 30,
      "mOpen": 20,
      "browY": -86,
      "shake": 0.3
    },
    "fx": "sweat"
  },
  "FURIOUS": {
    "base": {
      "lidT": 0.5,
      "mW": 34,
      "mOpen": 18,
      "mCurve": -6,
      "browY": -42,
      "browOp": 1,
      "shake": 0.22
    },
    "L": {
      "browA": 22,
      "lidA": 18,
      "rot": -5
    },
    "R": {
      "browA": -22,
      "lidA": -18,
      "rot": 5
    }
  },
  "SNOOZY": {
    "base": {
      "mW": 26,
      "mOpen": 20,
      "gby": 3,
      "browOp": 0.4
    },
    "L": {
      "lidT": 0.85
    },
    "R": {
      "lidT": 0.5
    },
    "fx": "zzz"
  },
  "YAWNING": {
    "base": {
      "lidT": 0.72,
      "mW": 24,
      "mOpen": 26,
      "browY": -54,
      "browOp": 0.5,
      "gby": 2
    }
  },
  "COUGHING": {
    "base": {
      "lidT": 0.6,
      "mW": 22,
      "mOpen": 10,
      "shake": 0.22,
      "browY": -52
    }
  },
  "COLD": {
    "base": {
      "lidT": 0.3,
      "mW": 30,
      "mCurve": -6,
      "mSkew": 0.4,
      "shake": 0.28,
      "browY": -60
    },
    "fx": "flake"
  },
  "HOT": {
    "base": {
      "lidT": 0.5,
      "mW": 26,
      "mOpen": 15,
      "blush": 1,
      "browY": -56
    },
    "fx": "sweat"
  },
  "SICK": {
    "base": {
      "lidT": 0.55,
      "mCurve": -10,
      "mW": 26,
      "mSkew": 0.3,
      "browY": -58,
      "gby": 3
    },
    "L": {
      "browA": -10
    },
    "R": {
      "browA": 10
    }
  },
  "NAUSEOUS": {
    "base": {
      "lidT": 0.45,
      "cross": 0.35,
      "mCurve": -8,
      "mW": 28,
      "mSkew": 0.6,
      "shake": 0.16,
      "gby": 4
    }
  },
  "SINGING": {
    "base": {
      "cres": 0.6,
      "mW": 26,
      "mOpen": 24,
      "browY": -72
    },
    "fx": "notes"
  },
  "EATING": {
    "base": {
      "cres": 0.5,
      "mW": 24,
      "mOpen": 12,
      "blush": 0.3
    }
  },
  "CODING": {
    "base": {
      "lidT": 0.3,
      "lidB": 0.1,
      "gby": 6,
      "mW": 20,
      "mCurve": 2,
      "mOpen": 5,
      "browY": -60
    },
    "fx": "code"
  },
  "SHOOTING": {
    "base": {
      "mW": 26,
      "mCurve": 4,
      "mSkew": 0.5,
      "browOp": 1
    },
    "L": {
      "lidT": 0.15,
      "browA": 12
    },
    "R": {
      "lidT": 0.75,
      "browA": -16
    },
    "fx": "pew"
  },
  "HIT": {
    "base": {
      "cross": 0.85,
      "mW": 26,
      "mCurve": -10,
      "mOpen": 12,
      "shake": 0.32,
      "browOp": 0
    }
  },
  "PARTY": {
    "base": {
      "cres": 0.7,
      "mW": 36,
      "mOpen": 18,
      "mCurve": 8,
      "blush": 0.4,
      "browY": -76
    },
    "fx": "notes"
  },
  "VIBING": {
    "base": {
      "lidT": 0.55,
      "mCurve": 12,
      "mW": 30,
      "blush": 0.3,
      "browY": -62
    },
    "fx": "notes"
  }
};

/** states that auto-revert to neutral after N ms */
export const TRANSIENT: Record<string, number> = {
  "YAWNING": 2600,
  "COUGHING": 2300,
  "HIT": 1900
};

export const EMOTION_NAMES = Object.keys(EMOTIONS);
