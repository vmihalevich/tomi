import { destroyCharts } from './charts';

const cleanups: (() => void)[] = [];

/** Register anything a view leaves running — timers, listeners on window — for teardown. */
export function onCleanup(fn: () => void): void {
  cleanups.push(fn);
}

/**
 * Called by the shell before a view renders.
 *
 * A view replaces the container's innerHTML, which detaches the canvases but leaves the
 * Chart.js instances alive: they keep their resize observers, their animation frames and a
 * reference to a dead node. Ten tab switches later the panel is running ten invisible
 * charts. Same story for the activity tab's poll timer.
 */
export function disposeView(): void {
  while (cleanups.length) {
    try {
      cleanups.pop()!();
    } catch {
      /* a broken teardown must not stop the rest of them */
    }
  }
  destroyCharts();
}
