import { MAIN, ACC } from '@/settings/store';
import { C } from '@/config/themes';
import { OVERLAYS, OVERLAY_IDS, EYE_KEEPOUT } from '@/face/overlays';
import { EYE_DX } from '@/face/emotion-data';
import type {
  FaceView, OverlayDrawCtx, OverlayId, OverlayInst, OverlayQuery,
} from '@/face/overlay-types';

/**
 * The overlay contact sheet: every element at once, on a ghost of the face, at full
 * resolution.
 *
 * The live harness (`?emocycle&overlays`) is the honest test — an element has to survive the
 * grid, on a real face, next to whatever else is on — but it shows one element at a time
 * behind a 64-column downsample, and reviewing the whole catalogue that way means one pass
 * per element and no way to compare two. The usual visual bugs are geometry — a shape inside
 * the right eye, a wash that swallows the face — and a sheet at 1:1 with the eye box drawn
 * on it makes those obvious in one look.
 *
 * So this is a *complement*, not a replacement, and it is deliberately not the same code
 * path: it calls each element's `draw` directly with a synthetic `FaceView`, which is also
 * what lets it hold every gate open — or shut — on demand. Press 1..8 to hand every element
 * a different face and watch which clocks stop.
 *
 *   ?ovlsheet            page 0, four columns by three rows
 *   ?ovlsheet=2          page 2
 *   ?ovlsheet&cols=6&rows=4  more, smaller
 *   ?ovlsheet&face=4     which synthetic face, without needing the keyboard
 *   1..8                 which synthetic face every cell is handed
 *   ← →                  page
 *   space                freeze the clocks
 *
 * Each cell also reports the element's worst-frame draw-call count — see `countOps`. Press
 * `o` to dump the whole catalogue's counts to the console, which is where the numbers in the
 * report come from.
 */

/**
 * The synthetic faces. Each one is chosen to open or shut a particular family of gates.
 *
 * Exported because `dev/verify-sheet.ts` measures every element's clearance from the eye box
 * over the same eight faces. A second, private copy of this list there would drift, and the
 * clearance number is only worth anything if it was taken over the faces the sheet shows.
 */
export const FACES: readonly { key: string; label: string; v: Partial<FaceView> }[] = [
  { key: '1', label: 'rest', v: {} },
  { key: '2', label: 'looking up', v: { lookUp: 1, gazeUp: 1, gazeY: -8 } },
  { key: '3', label: 'looking down', v: { lookUp: -1, gazeUp: -1, gazeY: 8 } },
  { key: '4', label: 'eyes shut', v: { lidT: 1, lidB: 0.4, closed: 1, lookUp: -0.3 } },
  { key: '5', label: 'mouth open', v: { mouthOpen: 26, mouthCurve: 8 } },
  { key: '6', label: 'big smile', v: { mouthCurve: 22, closed: 0.5, blush: 0.4 } },
  { key: '7', label: 'downcast', v: { mouthCurve: -12, lidT: 0.34, closed: 0.45, lookUp: -0.6 } },
  { key: '8', label: 'shaking', v: { shake: 0.85, mouthCurve: -6 } },
];

export const REST: FaceView = {
  gazeX: 0, gazeY: 0, gazeUp: 0, lookUp: 0, lookX: 0, lidT: 0.06, lidB: 0, closed: 0.06,
  blush: 0, mouthOpen: 7, mouthCurve: 7, shake: 0, emotion: 'NEUTRAL', emotionMs: 2000,
};

/** One instance per element, exactly as the real pool does it — same fields, own clocks. */
const insts = new Map<OverlayId, OverlayInst>();
for (const id of OVERLAY_IDS) {
  insts.set(id, { id, intensity: 1, target: 1, phase: 0, age: 4000, gate: 1, s0: 0, s1: 0 });
}

/**
 * The sibling query, answering "everything is on".
 *
 * That is the right answer for a sheet: the point is to see each element's own art, and an
 * interaction that only fires when its partner is live would otherwise never be visible
 * here. It does mean the rain cell shows itself sheltered and the sun cell shows itself
 * shaded — which is why the interactions are reviewed on the live harness, in pairs, and
 * this cell says so in its label.
 */
const allOn: OverlayQuery = { live: () => 1 };

/**
 * Count the draw calls one element makes in a frame.
 *
 * The layer runs every frame under a downsampling pipeline that is itself the frame's main
 * cost, so "how expensive is this element" has to be answerable per element, and answerable
 * with a number rather than a shrug. Estimating it by reading the code is how you end up
 * reporting that a thought bubble costs four operations when it costs nine.
 *
 * So the sheet's own context is patched to tally the calls that actually submit geometry —
 * a `fill` or a `stroke` is work for the rasteriser; a `beginPath` or a style assignment is
 * bookkeeping. The tally resets per cell and the maximum over the run is what gets shown,
 * because several elements draw nothing on most frames (lightning between strikes) and their
 * worst frame is the one that matters.
 *
 * Patched on this canvas only, and this canvas exists only on the sheet page.
 */
const OP_KEYS = ['fill', 'stroke', 'fillText', 'fillRect', 'strokeRect', 'clip'] as const;
type OpKey = (typeof OP_KEYS)[number];

let ops = 0;

function countOps(c: CanvasRenderingContext2D): void {
  // one cast, in one place: patching a method on a DOM object cannot be expressed in the
  // lib types, and the alternative is a Proxy on the hottest object in the file
  const bag = c as unknown as Record<OpKey, (...args: unknown[]) => unknown>;
  for (const k of OP_KEYS) {
    const orig = bag[k].bind(c);
    bag[k] = (...args: unknown[]): unknown => {
      ops++;
      return orig(...args);
    };
  }
}

/**
 * Measure every element's worst-frame draw-call count, synchronously, off screen.
 *
 * The obvious way to get these numbers is to watch the sheet render and read the counters
 * afterwards, and that works — but it measures whatever the animation happened to be doing,
 * and several elements are only expensive on a frame that comes round every few seconds
 * (lightning strikes, a tear swells). So instead: every element,
 * crossed with every synthetic face, crossed with a spread of phases, drawn into a throwaway
 * canvas, counting as it goes. One call, no waiting, and the number is a real maximum
 * rather than a sample.
 *
 * Exposed as `__ovlOpsAll()` on the sheet page, which is where the report's numbers come
 * from — a table of costs that was typed in by hand is a table of guesses.
 */
function measureOps(): Record<string, number> {
  const cv = document.createElement('canvas');
  cv.width = 480;
  cv.height = 270;
  const mc = cv.getContext('2d');
  if (!mc) throw new Error('2d context unavailable');
  countOps(mc);

  const v: FaceView = { ...REST };
  const probe: OverlayDrawCtx = {
    c: mc, now: 0, dt: 1 / 60, phase: 0, a: 1, view: v, q: allOn, main: MAIN, acc: ACC,
    inst: insts.get(OVERLAY_IDS[0])!,
  };
  const out: Record<string, number> = {};

  for (const id of OVERLAY_IDS) {
    const def = OVERLAYS[id];
    const inst: OverlayInst = { id, intensity: 1, target: 1, phase: 0, age: 4000, gate: 1, s0: 0, s1: 0 };
    probe.inst = inst;
    let max = 0;
    for (const f of FACES) {
      Object.assign(v, REST, f.v);
      // 40 phases over twelve seconds: enough to land inside a lightning strike, a page turn
      // and the fat end of a tear
      for (let k = 0; k < 40; k++) {
        inst.phase = k * 0.3;
        probe.phase = inst.phase;
        probe.now = 1000 + k * 300;
        ops = 0;
        def.drawBack?.(probe);
        def.draw(probe);
        if (ops > max) max = ops;
      }
    }
    out[id] = max;
  }
  return out;
}

/**
 * Render one still frame of a composition into an offscreen canvas and hand back a PNG.
 *
 * `__ovlStill('blanket+thermometer', '4', 6)` — the ids, which synthetic face, and how many
 * seconds of gated phase to advance to first.
 *
 * This exists because of the environment, not because of the code. The sheet and the live
 * harness both draw inside `requestAnimationFrame`, and Chrome suspends rAF in a background
 * tab and eventually freezes the renderer outright; with several agents sharing one browser a
 * tab spends most of its life there. When that happens the page does not report an error —
 * the canvas simply stays at whatever it last painted, or at 300 × 150 of nothing, and a
 * screenshot of it is a screenshot of a stopped clock.
 *
 * Everything here is synchronous: one `for` loop of `dt` steps to walk the clocks to where you
 * want them, then the three z-bands drawn in order, then `toDataURL`. No animation frame, no
 * compositor, no window focus. The result is a string, which means it survives being read out
 * of the page and written to a file — and a PNG on disk can be looked at whatever Chrome is
 * doing with its tabs.
 *
 * Ops are not counted here on purpose: `__ovlOpsAll` already measures the worst frame across
 * every face and forty phases, which is a better number than one frame's.
 */
export function stillFrame(
  ids: readonly OverlayId[],
  faceKey: string,
  seconds: number,
): string {
  const cv = document.createElement('canvas');
  const S = 2;
  cv.width = 480 * S;
  cv.height = 270 * S;
  const c = cv.getContext('2d');
  if (!c) throw new Error('2d context unavailable');
  c.scale(S, S);
  c.fillStyle = '#06090c';
  c.fillRect(0, 0, 480, 270);

  const v: FaceView = { ...REST, ...(FACES.find((f) => f.key === faceKey)?.v ?? {}) };
  ghost(c);

  // one query answering with this composition only, rather than "everything is on": a still
  // of `rain` should not show itself sheltered by an umbrella that is not in the picture
  const live: OverlayQuery = { live: (id) => (ids.includes(id) ? 1 : 0) };

  const local = new Map<OverlayId, OverlayInst>();
  for (const id of ids) {
    local.set(id, { id, intensity: 1, target: 1, phase: 0, age: seconds * 1000 + 500, gate: 1, s0: 0, s1: 0 });
  }
  const dt = 1 / 60;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    for (const id of ids) {
      const inst = local.get(id)!;
      const def = OVERLAYS[id];
      inst.gate = def.gate ? Math.max(0, def.gate(v, live)) : 1;
      inst.phase += dt * inst.gate;
    }
  }

  const ctx: OverlayDrawCtx = {
    c, now: 4000 + seconds * 1000, dt, phase: 0, a: 1, view: v, q: live, main: MAIN, acc: ACC,
    inst: local.get(ids[0]) ?? { id: ids[0], intensity: 1, target: 1, phase: 0, age: 0, gate: 1, s0: 0, s1: 0 },
  };
  const paint = (id: OverlayId, back: boolean): void => {
    const inst = local.get(id)!;
    const def = OVERLAYS[id];
    ctx.inst = inst;
    ctx.phase = inst.phase;
    if (back) def.drawBack?.(ctx);
    else def.draw(ctx);
  };
  // the real painting order: everything's back half, then band by band
  for (const id of ids) if (OVERLAYS[id].drawBack) paint(id, true);
  for (const band of ['back', 'face', 'front'] as const) {
    for (const id of ids) if (OVERLAYS[id].z === band) paint(id, false);
  }
  return cv.toDataURL('image/png');
}

/** The ghost face: enough of it to judge where an element sits, and nothing more. */
function ghost(c: CanvasRenderingContext2D): void {
  c.save();
  c.globalAlpha = 0.5;
  c.fillStyle = C(MAIN, 1);
  for (const s of [-1, 1]) {
    c.beginPath();
    c.roundRect(240 + s * EYE_DX - 42, 63, 84, 84, 22);
    c.fill();
  }
  c.strokeStyle = C(MAIN, 1);
  c.lineWidth = 9;
  c.lineCap = 'round';
  c.beginPath();
  for (const s of [-1, 1]) {
    c.moveTo(240 + s * EYE_DX - 34, 41);
    c.lineTo(240 + s * EYE_DX + 34, 41);
  }
  c.moveTo(225, 182);
  c.quadraticCurveTo(240, 192, 255, 182);
  c.stroke();
  c.restore();

  // the keep-out box: the widest eye's outer edge and vertical extent. Anything opaque
  // crossing this line between those two heights merges with the eye at 64 columns.
  c.save();
  c.strokeStyle = 'rgba(255,80,80,.55)';
  c.setLineDash([7, 6]);
  c.lineWidth = 2;
  c.strokeRect(480 - EYE_KEEPOUT.x, EYE_KEEPOUT.top, EYE_KEEPOUT.x * 2 - 480, EYE_KEEPOUT.bottom - EYE_KEEPOUT.top);
  c.setLineDash([]);
  c.restore();
}

export function startOverlaySheet(): boolean {
  const p = new URLSearchParams(location.search);
  if (!p.has('ovlsheet')) return false;

  const cols = Math.max(1, Number(p.get('cols')) || 4);
  const rows = Math.max(1, Number(p.get('rows')) || 3);
  let page = Math.max(0, Number(p.get('ovlsheet')) || 0);
  // `&face=4` as well as the 1..8 keys: a keystroke needs the tab to have focus, and on a
  // machine where several agents drive one browser it very often does not
  let faceIdx = Math.max(0, FACES.findIndex((f) => f.key === (p.get('face') ?? '1')));
  let frozen = false;

  // the app's own canvas is not what we are looking at
  const grid = document.getElementById('cvGrid');
  if (grid) grid.style.display = 'none';
  document.body.style.background = '#06090c';

  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:80';
  document.body.appendChild(cv);
  const c = cv.getContext('2d');
  if (!c) throw new Error('2d context unavailable');
  countOps(c);
  /** worst frame seen per element, so an element that mostly draws nothing still reports */
  const worst = new Map<OverlayId, number>();
  // also readable as data, because the numbers belong in a table and a console dump of
  // seventy-three lines is not one
  const dbg = window as unknown as {
    __ovlOps?: () => Record<string, number>;
    __ovlOpsAll?: () => Record<string, number>;
  };
  dbg.__ovlOps = () => Object.fromEntries(worst);
  dbg.__ovlOpsAll = measureOps;

  const hud = document.createElement('div');
  // bottom-right, because the top-left is cell one and a HUD that hides an element is not a
  // help — the last row is short on the last page and there is always room down there
  hud.style.cssText =
    'position:fixed;right:8px;bottom:8px;z-index:90;font:700 12px/1.5 "JetBrains Mono",monospace;' +
    'color:#eaf6ff;background:rgba(0,0,0,.72);padding:6px 10px;border:1px solid rgba(255,255,255,.2);' +
    'pointer-events:none;white-space:pre';
  document.body.appendChild(hud);

  const view: FaceView = { ...REST };
  const ctx: OverlayDrawCtx = {
    c, now: 0, dt: 0, phase: 0, a: 1, view, q: allOn, main: MAIN, acc: ACC,
    inst: insts.get(OVERLAY_IDS[0])!,
  };

  let last = performance.now();

  const frame = (now: number): void => {
    const dt = frozen ? 0 : Math.min(0.05, (now - last) / 1000);
    last = now;

    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }

    Object.assign(view, REST, FACES[faceIdx].v);

    const per = cols * rows;
    const pages = Math.ceil(OVERLAY_IDS.length / per);
    page = ((page % pages) + pages) % pages;
    const ids = OVERLAY_IDS.slice(page * per, page * per + per);

    const cw = (W * dpr) / cols;
    const ch = (H * dpr) / rows;
    const k = Math.min(cw / 480, (ch - 18 * dpr) / 270);

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#06090c';
    c.fillRect(0, 0, cv.width, cv.height);

    ctx.now = now;
    ctx.dt = dt;

    ids.forEach((id, i) => {
      const def = OVERLAYS[id];
      const inst = insts.get(id)!;
      inst.gate = def.gate ? Math.max(0, def.gate(view, allOn)) : 1;
      inst.phase += dt * inst.gate;
      inst.age += dt * 1000;

      const cx = (i % cols) * cw;
      const cy = ((i / cols) | 0) * ch;

      c.save();
      c.beginPath();
      c.rect(cx, cy, cw, ch);
      c.clip();
      c.strokeStyle = 'rgba(255,255,255,.08)';
      c.lineWidth = 1;
      c.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);

      c.translate(cx + (cw - 480 * k) / 2, cy + 14 * dpr);
      c.scale(k, k);
      ghost(c);

      ctx.inst = inst;
      ctx.phase = inst.phase;
      ctx.a = 1;
      // the ghost and the cell frame are drawn before this line and must not be counted
      ops = 0;
      def.drawBack?.(ctx);
      def.draw(ctx);
      worst.set(id, Math.max(worst.get(id) ?? 0, ops));
      c.restore();

      c.save();
      c.fillStyle = inst.gate < 0.001 ? '#ff9a6b' : '#8ff0d8';
      c.font = `700 ${11 * dpr}px "JetBrains Mono",monospace`;
      c.fillText(
        `${id}  ${def.slot ?? '—'}/${def.z}  g${inst.gate.toFixed(2)} p${inst.phase.toFixed(1)}` +
          `  ${worst.get(id) ?? 0} ops`,
        cx + 6 * dpr, cy + 12 * dpr,
      );
      c.restore();
    });

    hud.textContent =
      `overlay sheet — page ${page + 1}/${pages}, ${ids.length} of ${OVERLAY_IDS.length}\n` +
      `face [${FACES[faceIdx].key}] ${FACES[faceIdx].label}${frozen ? '  (frozen)' : ''}\n` +
      `1..8 face · ← → page · space freeze · every sibling reads as live`;

    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  addEventListener('keydown', (e) => {
    const n = FACES.findIndex((f) => f.key === e.key);
    if (n >= 0) faceIdx = n;
    if (e.code === 'ArrowRight') page++;
    if (e.code === 'ArrowLeft') page--;
    if (e.code === 'Space') {
      frozen = !frozen;
      e.preventDefault();
    }
    if (e.key === 'o') {
      // only the pages that have been visited have numbers, so say which
      const rows = OVERLAY_IDS.filter((id) => worst.has(id)).map(
        (id) => [id, OVERLAYS[id].slot ?? '-', OVERLAYS[id].z, worst.get(id)].join(' | '),
      );
      for (const r of ['id | slot | z | ops', ...rows]) console.info(r);
    }
  });

  console.info(`[ovlsheet] ${OVERLAY_IDS.length} elements, ${cols}x${rows} per page`);
  return true;
}
