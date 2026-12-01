import { COMPLEX_SCRIPT, RTL_SCRIPT, type Token } from './tokens';

/**
 * One word, aligned on its fixation letter: that letter sits on `cx` and is drawn in the
 * accent, with a thin tick above and below it, so the eye never has to move. Shared by the
 * trainer and the word-by-word reply. Joined scripts (Arabic, Devanagari, Thai…) are drawn
 * whole — splitting them per letter breaks their shaping — and keep only the ticks.
 */
interface FocusStyle {
  family: string;
  weight: number;
  /** starting size; shrunk until the word fits `maxW` around `cx` */
  px: number;
  maxW: number;
  fg: string;
  acc: string;
  tick: string;
  /** dark outline under the glyphs, for text drawn over the face */
  outline?: boolean;
}

export function drawFocusWord(c: CanvasRenderingContext2D, tk: Token, cx: number, cy: number, st: FocusStyle): void {
  const s = tk.text;
  const whole = COMPLEX_SCRIPT.test(s);
  const pre = whole ? '' : s.slice(0, tk.orp);
  const mid = whole ? '' : s.slice(tk.orp, tk.orp + tk.orpLen);
  const post = whole ? '' : s.slice(tk.orp + tk.orpLen);

  c.textBaseline = 'middle';
  c.letterSpacing = '0px';
  let px = st.px;
  let wp = 0;
  let wm = 0;
  let wAll = 0;
  for (;;) {
    c.font = `${st.weight} ${px}px ${st.family}`;
    wAll = c.measureText(s).width;
    if (!whole) {
      wp = c.measureText(pre).width;
      wm = c.measureText(mid).width;
    }
    // the fixation point is fixed, so each side has to fit in its own half
    const left = whole ? wAll / 2 : wp + wm / 2;
    const right = wAll - left;
    if (px <= 10 || Math.max(left, right) <= st.maxW / 2) break;
    px -= 2;
  }

  if (st.outline) {
    c.lineJoin = 'round';
    c.lineWidth = Math.max(2, px * 0.16);
    c.strokeStyle = 'rgba(0,0,0,0.85)';
  }
  if (whole) {
    c.direction = RTL_SCRIPT.test(s) ? 'rtl' : 'ltr';
    c.textAlign = 'center';
    if (st.outline) c.strokeText(s, cx, cy);
    c.fillStyle = st.fg;
    c.fillText(s, cx, cy);
    c.direction = 'ltr';
  } else {
    c.direction = 'ltr';
    c.textAlign = 'left';
    const x0 = cx - wp - wm / 2;
    if (st.outline) c.strokeText(s, x0, cy);
    c.fillStyle = st.fg;
    if (pre) c.fillText(pre, x0, cy);
    if (post) c.fillText(post, x0 + wp + wm, cy);
    c.fillStyle = st.acc;
    c.fillText(mid, x0 + wp, cy);
  }

  c.fillStyle = st.tick;
  const h = px * 0.32;
  const gap = px * 0.72;
  c.fillRect(cx - 1, cy - gap - h, 2, h);
  c.fillRect(cx - 1, cy + gap, 2, h);
}
