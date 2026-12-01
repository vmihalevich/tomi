import { setEmotion, getEmotion } from '@/face/state';
import { isOverlayId } from '@/face/overlays';
import { overlayInst, overlayBias, faceView } from '@/face/overlay-state';
import { claimFace, claimOverlays, heldOverlays, PRIORITY } from '@/behaviour';
import type { OverlayId } from '@/face/overlay-types';
import { PROBES } from './overlay-probes';

/**
 * The interaction probe: `?ovlprobe`.
 *
 * Everything else in `src/dev` is for looking at. This one is for reading, and it exists
 * because two claims the layer makes are arithmetic rather than aesthetic, and arithmetic
 * can be wrong in a way that looks fine:
 *
 *   - **a frozen clock resumes where it stopped.** A thought bubble pausing while the eyes
 *     drop is the layer's whole reason for having its own clocks. One that restarted on
 *     every glance would look almost identical in motion and be a completely different
 *     mechanism, and "almost identical in motion" is exactly what nobody notices.
 *   - **one overlay reads another.** Tinted glass cancelling the sun's squint, an umbrella
 *     lifting the rain's downcast brow, a gloom weighing on the brow: each is a
 *     number in one element's bias computed from another element's intensity. Nothing on
 *     screen says whether it is 0.05 or 0.32.
 *
 * So this page drives the compositions itself, samples the numbers, and prints them with a
 * verdict. It is not a test suite and it is not run by anything — it is a page you open when
 * you have touched a gate or a bias, and it takes about a minute. That is the honest place
 * for a check on a subsystem whose output is a picture: not in CI pretending to be a unit
 * test, and not absent.
 *
 * Everything goes through `claimOverlays`, the same arbiter the model uses.
 */

interface Sample {
  bias: Record<string, number>;
  gate: Record<string, number>;
  phase: Record<string, number>;
  lookUp: number;
  closed: number;
}

function sample(ids: readonly OverlayId[]): Sample {
  const b = overlayBias();
  const gate: Record<string, number> = {};
  const phase: Record<string, number> = {};
  for (const id of ids) {
    const i = overlayInst(id);
    gate[id] = +i.gate.toFixed(3);
    phase[id] = +i.phase.toFixed(3);
  }
  const v = faceView(performance.now());
  return {
    bias: {
      lidT: +b.lidT.toFixed(3), lidB: +b.lidB.toFixed(3), blush: +b.blush.toFixed(3),
      browY: +b.browY.toFixed(2), eyeHide: +b.eyeHide.toFixed(3),
    },
    gate,
    phase,
    lookUp: +v.lookUp.toFixed(3),
    closed: +v.closed.toFixed(3),
  };
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Set a composition, and hold the face against the drift while it is measured.
 *
 * `setEmotion` alone leaves the arbiter's claim empty, so `tickBehaviour`'s neutral drift can
 * take the face back mid-sample — a reading of NEUTRAL filed under whatever was asked for.
 * The claim goes first and the `setEmotion` after it pins variant 0, since a claim picks a
 * rendition at random and two renditions of one emotion do not always have the same lids.
 */
function face(name: string): void {
  claimFace(name, { priority: PRIORITY.ai, holdMs: 30_000 });
  setEmotion(name, 0);
}

function put(ids: string, name: string): readonly OverlayId[] {
  const list = ids.split('+').map((s) => s.trim()).filter((s): s is OverlayId => isOverlayId(s));
  face(name);
  claimOverlays(list, { priority: PRIORITY.ai, holdMs: 600_000 });
  return list;
}

/**
 * How long a composition is given to settle before it is measured.
 *
 * The slowest fade in the catalogue is 0.9 s, so 1.4 s leaves an element at about 79% of
 * full intensity — and every reading here is a comparison between two compositions measured
 * the same way, so the shortfall cancels. What matters is that it is the same for both.
 */
const SETTLE = 1400;
/** how long a shut gate is watched, twice, to prove the clock is not merely slow */
const HOLD = 1000;

/**
 * The report is mirrored into localStorage as it goes.
 *
 * A run takes about a minute, which is longer than a browser tab survives on a machine where
 * five agents are driving one browser between them. The key is this dev server's own origin,
 * so the last finished run is still readable after the tab has been sent elsewhere and
 * brought back.
 */
const STORE_KEY = 'ovlprobe.last';

export function startOverlayProbe(): boolean {
  if (!new URLSearchParams(location.search).has('ovlprobe')) return false;

  const grid = document.getElementById('cvGrid');
  if (grid) grid.style.opacity = '0.12';

  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:0;z-index:95;margin:0;padding:16px 20px;overflow:auto;' +
    'font:12px/1.55 "JetBrains Mono",monospace;color:#dff3ff;background:rgba(4,7,10,.9)';
  document.body.appendChild(pre);

  const prev = (() => {
    try {
      return localStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  })();
  if (prev) console.info(`[ovlprobe] previous run:
${prev}`);

  const lines: string[] = ['overlay interaction probe — driving the compositions itself', ''];
  let pass = 0;
  let fail = 0;
  const flush = (): void => {
    const text = `${lines.join('\n')}\n\n${pass} pass, ${fail} fail`;
    pre.textContent = text;
    try {
      localStorage.setItem(STORE_KEY, text);
    } catch {
      /* a window with no storage is not a reason to stop measuring */
    }
  };
  flush();

  const verdict = (ok: boolean): string => {
    if (ok) pass++;
    else fail++;
    return ok ? 'PASS' : 'FAIL';
  };

  void (async () => {
    for (const p of PROBES) {
      if (p.kind === 'pair') {
        const [aIds, aFace] = p.a;
        put(aIds, aFace);
        await wait(SETTLE);
        const sa = sample(heldOverlays());
        const [bIds, bFace] = p.b;
        put(bIds, bFace);
        await wait(SETTLE);
        const sb = sample(heldOverlays());
        const x = sa.bias[p.field];
        const y = sb.bias[p.field];
        lines.push(
          `[${verdict(p.want(x, y))}] ${p.label}`,
          `       ${aIds} @${aFace}  ${p.field} ${x}   ->   ${bIds} @${bFace}  ${p.field} ${y}`,
          `       ${p.says}`,
          '',
        );
      } else if (p.kind === 'scale') {
        put(p.ids, p.a);
        await wait(SETTLE);
        const x = sample(heldOverlays()).gate[p.watch] ?? 0;
        face(p.b);
        await wait(SETTLE);
        const y = sample(heldOverlays()).gate[p.watch] ?? 0;
        lines.push(
          `[${verdict(p.want(x, y))}] ${p.label}`,
          `       ${p.ids} @${p.a}  gate ${x}   ->   @${p.b}  gate ${y}`,
          `       ${p.says}`,
          '',
        );
      } else if (p.kind === 'ratio') {
        put(p.a, p.on);
        await wait(SETTLE);
        const x = sample(heldOverlays()).gate[p.watch] ?? 0;
        put(p.b, p.on);
        await wait(SETTLE);
        const y = sample(heldOverlays()).gate[p.watch] ?? 0;
        lines.push(
          `[${verdict(p.want(x, y))}] ${p.label}`,
          `       ${p.a} @${p.on}  gate(${p.watch}) ${x}   ->   ${p.b}  gate(${p.watch}) ${y}`,
          `       ${p.says}`,
          '',
        );
      } else {
        // open the gate, let it run, shut it, prove the clock stopped, open it again
        const ids = put(p.ids, p.open);
        await wait(SETTLE);
        const p1 = sample(ids).phase[p.watch];
        face(p.shut);
        await wait(HOLD);
        const p2 = sample(ids).phase[p.watch];
        const g2 = sample(ids).gate[p.watch];
        await wait(HOLD);
        const p3 = sample(ids).phase[p.watch];
        face(p.open);
        await wait(HOLD);
        const p4 = sample(ids).phase[p.watch];
        // frozen between the two shut samples, moved on from there, and did not restart
        const froze = Math.abs(p3 - p2) < 0.02 && g2 < 0.02;
        const resumed = p4 > p3 + 0.05 && p4 > p1;
        lines.push(
          `[${verdict(froze && resumed)}] ${p.label}  (${p.ids})`,
          `       ${p.open} phase ${p1}  ->  ${p.shut} gate ${g2} phase ${p2} then ${p3}` +
            `  ->  ${p.open} phase ${p4}`,
          `       ${p.says}`,
          '',
        );
      }
      flush();
    }
    lines.push(`done — face left on ${getEmotion()}`);
    flush();
    console.info(`[ovlprobe] ${pass} pass, ${fail} fail`);
  })();

  return true;
}
