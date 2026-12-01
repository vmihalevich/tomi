/**
 * Where a chat turn's time goes, one log line per turn (`chat turn`): each stage's own
 * milliseconds, so "slow" can be pinned on recall, the reservation, the provider or the write.
 * Counts and names only: never message text, prompts or keys.
 */
export interface Stopwatch {
  /** closes the stage that ran since the previous lap */
  lap(stage: string): void;
  /** milliseconds since the stopwatch started, recorded under `name` once */
  mark(name: string): void;
  fields(): Record<string, number>;
}

export function stopwatch(): Stopwatch {
  const t0 = performance.now();
  let last = t0;
  const ms: Record<string, number> = {};
  return {
    lap(stage) {
      const now = performance.now();
      ms[`ms_${stage}`] = Math.round(now - last);
      last = now;
    },
    mark(name) {
      ms[`ms_${name}`] ??= Math.round(performance.now() - t0);
    },
    fields() {
      return { ...ms, ms_total: Math.round(performance.now() - t0) };
    },
  };
}
