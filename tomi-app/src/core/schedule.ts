/**
 * Deadline timers for things that must happen at a wall-clock moment rather than on
 * the next drawn frame: a countdown has to finish even when its scene is not on screen
 * and rAF is throttled to nothing by a hidden tab.
 */

export interface Scheduled {
  cancel(): void;
}

const MAX_STEP = 60000;

/**
 * Run `fn` once at the given `performance.now()` timestamp. The wait is re-armed in
 * chunks because background tabs stretch long timeouts unpredictably — each hop
 * re-reads the clock, so the callback lands late at worst, never early.
 */
export function scheduleAt(at: number, fn: () => void): Scheduled {
  let id: ReturnType<typeof setTimeout> | null = null;
  let done = false;

  const tick = (): void => {
    const left = at - performance.now();
    if (left <= 0) {
      done = true;
      id = null;
      fn();
      return;
    }
    id = setTimeout(tick, Math.min(left, MAX_STEP));
  };

  id = setTimeout(tick, Math.min(Math.max(0, at - performance.now()), MAX_STEP));

  return {
    cancel(): void {
      if (done) return;
      if (id !== null) clearTimeout(id);
      id = null;
      done = true;
    },
  };
}
