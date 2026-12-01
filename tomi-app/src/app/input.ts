import { out } from '@/core/canvas';
import { contV, zoneAt } from '@/core/layout';
import { currentScene } from '@/scenes/registry';
import { showScene } from '@/scenes';
import { closeChipHit } from '@/scenes/draw';
import { app } from './state';

type Hooks = {
  /** a tap should dismiss the on-screen reply */
  dismissReply: () => boolean;
  toggleVoice: () => void;
  revealDebug: () => void;
};

let hooks: Hooks | null = null;
export function bindInput(h: Hooks): void {
  hooks = h;
}

/** screen px → logical 480×270 content coordinates */
function toContent(e: PointerEvent): { x: number; y: number } {
  const r = out.cv.getBoundingClientRect();
  return {
    x: (e.clientX - r.left - (contV.cx - 240 * contV.k)) / contV.k,
    y: (e.clientY - r.top - (contV.cy - 135 * contV.k)) / contV.k,
  };
}

export function initCanvasInput(): void {
  const cv = out.cv;
  let taps: number[] = [];
  let lastTap = 0;

  /*
   * A double tap toggles voice-only mode — but only on the face.
   *
   * A tap that landed in the content zone belongs to whatever is drawn there: a board, a
   * widget, a reply. Games were unplayable because every second tap opened the microphone;
   * the old guard named one scene ('ttt'), which covered one board out of the catalogue and
   * nothing that arrived after it.
   *
   * Leaving voice-only is exempt from the rule on purpose. That mode hides every control on
   * the screen, so the gesture that gets out of it has to work wherever it lands — the other
   * two ways out are Escape and the status line, and neither exists on a phone with a game
   * on screen.
   */
  const voiceTap = (x: number, y: number): void => {
    if (app.voiceMode || zoneAt(x, y) === 'face') hooks?.toggleVoice();
  };
  cv.addEventListener('dblclick', (e) => voiceTap(e.clientX, e.clientY));
  cv.addEventListener('touchend', (e) => {
    const n = Date.now();
    // the second tap decides, and `touches` is already empty by touchend
    const t = e.changedTouches[0];
    if (t && n - lastTap < 320) voiceTap(t.clientX, t.clientY);
    lastTap = n;
  });

  // Voice-only removes every control from the screen, so on a keyboard there was nothing
  // left to press: the way in is a pointer gesture, and the way out has to exist without one.
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && app.voiceMode) {
      hooks?.toggleVoice();
      return;
    }
    if (app.voiceMode || app.scene === 'face' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') {
      // the settings sheet closes on its own Escape, and a half-typed message keeps its scene
      if (cfgOpen() || (typing(e.target) && (e.target as HTMLInputElement).value)) return;
      showScene('face');
      return;
    }
    if (typing(e.target)) return;
    if (currentScene()?.key?.(e)) e.preventDefault();
  });

  cv.addEventListener('pointerup', (e) => {
    const now = performance.now();
    taps.push(now);
    taps = taps.filter((t) => now - t < 5000);
    if (taps.length >= 7) {
      // seven quick taps reveal the hidden debug button
      taps = [];
      hooks?.revealDebug();
      return;
    }

    if (hooks?.dismissReply()) return;
    if (app.voiceMode) return;

    const { x, y } = toContent(e);
    const scene = currentScene();
    if (app.scene !== 'face') {
      if ((scene && !scene.ownExit && closeChipHit(x, y)) || zoneAt(e.clientX, e.clientY) === 'face') {
        showScene('face');
        return;
      }
    }
    scene?.tap?.(x, y);
  });
}

const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

// read off the DOM: the settings panel belongs to another layer
const cfgOpen = (): boolean => document.getElementById('btnCfg')?.getAttribute('aria-expanded') === 'true';
