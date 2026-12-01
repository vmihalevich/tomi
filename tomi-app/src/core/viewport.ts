/**
 * The on-screen keyboard on iOS.
 *
 * Safari ignores `interactive-widget=resizes-content`: the keyboard shrinks only the visual
 * viewport and pans it over the page, so the layout keeps its full height, the fixed input row sits
 * under the keys and the face is scrolled off the top. While a keyboard is up the body is
 * pinned to the visual viewport instead (`html.kb` in styles/base.css — a transformed body
 * is the containing block of every fixed child), and the canvas is sized to what is visible.
 * Android already resizes the layout viewport, so there the gap is zero and nothing changes.
 */

const vv = window.visualViewport;
/** below this the gap is browser chrome sliding, not a keyboard */
const MIN_KB = 120;
let up = false;

const editing = (): boolean => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

/** Height the app may draw in, CSS px. */
export function visibleHeight(): number {
  return up && vv ? Math.round(vv.height) : window.innerHeight;
}

/** `resize` is called when the drawable height changes; the pan is followed in CSS alone. */
export function watchKeyboard(resize: () => void): void {
  if (!vv) return;
  const root = document.documentElement;
  let h = visibleHeight();
  let raf = 0;
  const sync = (): void => {
    raf = 0;
    // a pinch-zoomed page has a short visual viewport too, and must keep panning freely
    // clientHeight is the layout viewport, which the keyboard leaves alone on iOS; innerHeight
    // there has followed the visual viewport in some versions and would hide the gap
    const full = root.clientHeight || window.innerHeight;
    const kb = editing() && Math.abs(vv.scale - 1) < 0.01 && full - vv.height > MIN_KB;
    if (kb !== up) {
      up = kb;
      root.classList.toggle('kb', kb);
    }
    if (kb) {
      root.style.setProperty('--vvh', `${vv.height}px`);
      root.style.setProperty('--vvt', `${vv.offsetTop}px`);
    }
    const nh = visibleHeight();
    if (nh !== h) {
      h = nh;
      resize();
    }
  };
  const later = (): void => {
    if (!raf) raf = requestAnimationFrame(sync);
  };
  vv.addEventListener('resize', later);
  vv.addEventListener('scroll', later);
  // the keyboard can go without a viewport event of its own when focus moves to the canvas
  document.addEventListener('focusin', later);
  document.addEventListener('focusout', () => setTimeout(later, 50));
}
