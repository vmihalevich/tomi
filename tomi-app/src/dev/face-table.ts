import { EMOTION_NAMES } from '@/face/emotions';
import { setEmotion } from '@/face/state';
import { faceView } from '@/face/overlay-state';
import { claimFace, PRIORITY } from '@/behaviour';
import type { FaceView } from '@/face/overlay-types';

/**
 * The gate table: `?ovltable`.
 *
 * Every gate in the overlay layer is a function of the live face, so writing an act means
 * knowing what each emotion actually does to `lookUp`, `closed`, `mouthOpen` and `shake`.
 * Guessing those goes wrong: SCARED, for one, has the widest-open eyes in the catalogue.
 *
 * The numbers used to be taken by hand with `__ovlSet('', 'FACE')` and read off a HUD, and
 * that is how the table in face/choreography.ts came to disagree with itself: two comments
 * say HOPEFUL has its eyes all but shut, one measurement says 0.06 — wide open. Worse, the
 * hand method was used while `?ovlprobe` was driving the face in another tab of the same
 * browser, so half the readings were of the probe's compositions rather than of the emotion.
 *
 * So it is a page now, and three things about how it samples are the point:
 *
 *  - **`closed` is the minimum over a window, not an instant.** `faceView` folds the blink
 *    in on purpose — an overlay should treat a blinking eye as a shut one — but a blink
 *    landing on the sample frame reports SCARED at 1.0 and turns the table into noise. The
 *    minimum over 500 ms is the emotion's own lid position with every blink removed.
 *  - **the mouth is sampled as a range.** `face/drive.ts` oscillates it for the talking and
 *    chewing faces, so one number is a lie about half the catalogue; a gate reading
 *    `mouthOpen` needs to know the trough as well as the peak.
 *  - **nothing else may be driving the face.** The walk asserts it: if `getEmotion()` is not
 *    what was set, the row is marked and the run says so at the end.
 *
 *   ?ovltable                 every emotion, ~1.4 s each
 *   ?ovltable=900             a shorter settle (the old default; see the note below)
 *   ?ovltable&only=A,B,C      just these
 *   ?ovltable&fresh           throw the cached rows away first
 *
 * The result is written to the page, to the console as TSV, and to localStorage as it goes.
 * Two facts about the environment shape all of that:
 *
 *  - **it only measures in a foreground tab.** The springs advance in the app's `requestAnimation
 *    Frame` loop, and Chrome suspends rAF and clamps `setTimeout` to a second in a background
 *    tab, so a run behind another tab produces a row every twenty seconds and eventually
 *    stops. Bring the tab to the front and leave it there.
 *  - **it resumes.** Every measured row is cached, and a reload skips what is already done —
 *    see the note on ROWS_KEY. With five agents editing this repository, a two-minute run
 *    that cannot survive a reload cannot be completed at all.
 */

interface Row {
  name: string;
  lookUp: number;
  lookX: number;
  closed: number;
  lidT: number;
  mouthMin: number;
  mouthMax: number;
  curve: number;
  shake: number;
  blush: number;
  /** true when something else took the face mid-sample */
  stolen: boolean;
}

const STORE_KEY = 'ovltable.last';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Watch one emotion for `ms` and reduce the window to one row.
 *
 * Sampled on a timer rather than per frame: the values come off the springs the renderer
 * reads, so any cadence sees the same curve, and a 25 ms tick over 500 ms is twenty samples
 * — enough to catch the trough of a mouth oscillating at 2 Hz and to miss no blink longer
 * than two frames.
 */
async function watch(name: string, ms: number): Promise<Row> {
  const r: Row = {
    name, lookUp: 0, lookX: 0, closed: 1, lidT: 1, mouthMin: 999, mouthMax: -999,
    curve: 0, shake: 0, blush: 0, stolen: false,
  };
  let n = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await wait(25);
    /*
     * A hidden tab is not a slow tab, it is a stopped one.
     *
     * The springs advance in the app's `requestAnimationFrame` loop and Chrome suspends rAF
     * behind another tab, so every sample taken there reads the *resting* face. That does not
     * look like a failure — it looks like a completed table in which a hundred and twenty-eight
     * emotions all measure 0.00 / 0.06 / 7.00, which is what happened before this check
     * existed and is a far more expensive kind of wrong than a missing row.
     *
     * So a row interrupted by the tab going away is thrown out rather than averaged, and the
     * walk waits for the tab to come back. `src/dev/gate-table.mjs` measures the same numbers
     * with no browser at all and is the better tool for a full sweep; this one is for watching
     * one face while it happens.
     */
    if (document.hidden) {
      r.stolen = true;
      while (document.hidden) await wait(250);
      return r;
    }
    const v: FaceView = faceView(performance.now());
    if (v.emotion !== name) r.stolen = true;
    // the lids: the minimum is the emotion's own position, blinks excluded
    if (v.closed < r.closed) r.closed = v.closed;
    if (v.lidT < r.lidT) r.lidT = v.lidT;
    if (v.mouthOpen < r.mouthMin) r.mouthMin = v.mouthOpen;
    if (v.mouthOpen > r.mouthMax) r.mouthMax = v.mouthOpen;
    // the gaze bias and the jitter amount are steady once settled; average them
    r.lookUp += v.lookUp;
    r.lookX += v.lookX;
    r.curve += v.mouthCurve;
    r.shake += v.shake;
    r.blush += v.blush;
    n++;
  }
  if (n) {
    r.lookUp /= n;
    r.lookX /= n;
    r.curve /= n;
    r.shake /= n;
    r.blush /= n;
  }
  return r;
}

const f2 = (x: number): string => x.toFixed(2);

export function startFaceTable(): boolean {
  const p = new URLSearchParams(location.search);
  if (!p.has('ovltable')) return false;

  // 4000, not 900: at 900 ms, 241 of 469 renditions still depend on the emotion that came
  // before them (94 by over three cells), so the table silently described the predecessor.
  // The plateau is 4 s. Still overridable — `?ovltable=900` reproduces the old runs.
  const settle = Number(p.get('ovltable')) || 4000;
  const window_ = 500;
  const only = (p.get('only') ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const names = only.length ? EMOTION_NAMES.filter((n) => only.includes(n)) : EMOTION_NAMES;

  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:0;z-index:95;margin:0;padding:14px 18px;overflow:auto;' +
    'font:11px/1.45 "JetBrains Mono",monospace;color:#dff3ff;background:rgba(4,7,10,.94)';
  document.body.appendChild(pre);

  /**
   * Rows carry over between reloads, and the run picks up where it stopped.
   *
   * Not a nicety. Five agents share this repository and four share this browser: every edit
   * any of them makes to a module the app imports triggers a full page reload here, and a
   * two-minute walk across a hundred and twenty-eight emotions never once got to the end
   * before something reloaded it. Six attempts, six runs abandoned between rows 5 and 28.
   *
   * So the measured rows live in localStorage under this dev server's own origin, and a fresh
   * load skips every name already in there. A reload now costs the row that was in flight
   * instead of the whole run, and the table finishes across as many reloads as it takes.
   *
   * `?ovltable&fresh` throws the cache away, which is what to use after touching a spring or
   * an emotion — the numbers are about the face, and the face is exactly what changes.
   */
  const ROWS_KEY = 'ovltable.rows';
  let skipped = 0;
  const rows: Row[] = (() => {
    if (p.has('fresh')) return [];
    try {
      const raw = localStorage.getItem(ROWS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? (parsed as Row[]) : [];
    } catch {
      return [];
    }
  })();
  const done = new Set(rows.map((r) => r.name));

  const head = 'emotion\tlookUp\tlookX\tclosed\tlidT\tmouthMin\tmouthMax\tcurve\tshake\tblush';
  const fmt = (r: Row): string =>
    [
      r.name, f2(r.lookUp), f2(r.lookX), f2(r.closed), f2(r.lidT),
      f2(r.mouthMin), f2(r.mouthMax), f2(r.curve), f2(r.shake), f2(r.blush),
    ].join('\t') + (r.stolen ? '\tSTOLEN' : '');

  const flush = (done: boolean): void => {
    const stolen = rows.filter((r) => r.stolen).length;
    const text = [
      `gate table — ${rows.length}/${names.length} measured, settle ${settle}ms + ${window_}ms window`,
      skipped ? `${skipped} row(s) dropped: the tab was hidden, so nothing was animating` : '',
      stolen ? `${stolen} row(s) STOLEN: something else was driving the face` : 'nothing else drove the face',
      done ? 'done' : 'running…',
      '',
      head,
      ...rows.map(fmt),
    ].join('\n');
    pre.textContent = text;
    try {
      localStorage.setItem(STORE_KEY, text);
      localStorage.setItem(ROWS_KEY, JSON.stringify(rows));
    } catch {
      /* a window with no storage is not a reason to stop measuring */
    }
  };
  flush(false);

  const dbg = window as unknown as { __faceTable?: () => Row[] };
  dbg.__faceTable = () => rows;

  void (async () => {
    // Let the app finish starting before the first claim.
    //
    // Without this the first row is always marked STOLEN and always reads as NEUTRAL: the
    // boot sequence sets its own face, and it does so after this module has already taken
    // the channel. One wasted second at the top of a four-minute run buys a table where a
    // STOLEN mark means something.
    await wait(1600);

    for (const name of names) {
      if (done.has(name)) continue;
      /*
       * Claim the channel first, then pin variant 0.
       *
       * `setEmotion` on its own writes the springs and leaves the arbiter's claim empty, so
       * `tickBehaviour`'s neutral drift is free to take the face back a second or two later
       * — and it did: the first run of this table reported one row STOLEN, which is the same
       * contamination the hand-taken numbers suffered from, arriving by a different door.
       * `claimFace` keeps the drift and the sleep timer out for the length of the sample;
       * the `setEmotion` after it is what pins the rendition, since a claim picks a variant
       * at random and two variants of one emotion do not always have the same lids.
       */
      claimFace(name, { priority: PRIORITY.ai, holdMs: settle + window_ + 600 });
      setEmotion(name, 0);
      await wait(settle);
      const row = await watch(name, window_);
      // a row the tab walked away from is not cached: the resume would trust it forever
      if (row.stolen) {
        skipped++;
        flush(false);
        continue;
      }
      rows.push(row);
      flush(false);
    }
    flush(true);
    console.info(`[ovltable]\n${[head, ...rows.map(fmt)].join('\n')}`);

    // the two lists an act author actually reaches for
    const up = rows.filter((r) => r.lookUp > 0.2).sort((a, b) => b.lookUp - a.lookUp);
    const down = rows.filter((r) => r.lookUp < -0.2).sort((a, b) => a.lookUp - b.lookUp);
    const shut = rows.filter((r) => r.closed > 0.4).sort((a, b) => b.closed - a.closed);
    const wide = rows.filter((r) => r.closed < 0.12).sort((a, b) => a.closed - b.closed);
    const wideMouth = rows.filter((r) => r.mouthMax > 20).sort((a, b) => b.mouthMax - a.mouthMax);
    console.info(`[ovltable] lifts the gaze: ${up.map((r) => `${r.name} ${f2(r.lookUp)}`).join(' · ')}`);
    console.info(`[ovltable] lowers it: ${down.map((r) => `${r.name} ${f2(r.lookUp)}`).join(' · ')}`);
    console.info(`[ovltable] shuts the eyes: ${shut.map((r) => `${r.name} ${f2(r.closed)}`).join(' · ')}`);
    console.info(`[ovltable] eyes wide: ${wide.map((r) => `${r.name} ${f2(r.closed)}`).join(' · ')}`);
    console.info(`[ovltable] widest mouths: ${wideMouth.map((r) => `${r.name} ${f2(r.mouthMax)}`).join(' · ')}`);
  })();

  return true;
}
