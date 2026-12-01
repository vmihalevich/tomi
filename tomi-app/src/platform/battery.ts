interface BatteryManager extends EventTarget {
  level: number;
  charging: boolean;
}

/** -1 until the browser tells us, or forever on browsers without the API (Safari, Firefox). */
export const battery = { level: -1, charging: false };

/**
 * A pinned reading, for looking at the states nobody can reach on demand.
 *
 * The gauge's two interesting animations fire at five percent and on the moment a cable goes
 * in, and neither can be reviewed by running the app: one needs a nearly flat battery and the
 * other needs a hand on a plug at the same instant as an eye on the screen. So in a dev build
 * `?batt=4` pins the level and `?batt=4&chg=1` pins it charging, in the same spirit as
 * `?emocycle` and `?vsheet`.
 *
 * It is a **pin, not a seed**: while it is set the real events are ignored, otherwise the
 * first `levelchange` from the OS would quietly undo it seconds later and the reviewer would
 * be told the animation is broken.
 *
 * Dropped from production builds — `import.meta.env.DEV` is a compile-time constant, so the
 * branch and the parse both vanish from the bundle.
 */
let pinned = false;

function readPin(): void {
  if (!import.meta.env.DEV) return;
  const p = new URLSearchParams(location.search).get('batt');
  if (p === null) return;
  const pct = Number(p);
  if (!Number.isFinite(pct)) return;
  pinned = true;
  battery.level = Math.min(1, Math.max(0, pct > 1 ? pct / 100 : pct));
  battery.charging = new URLSearchParams(location.search).get('chg') === '1';
}

export function watchBattery(): void {
  readPin();
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
  if (!nav.getBattery) return;
  void nav.getBattery().then((b) => {
    const sync = () => {
      if (pinned) return;
      battery.level = b.level;
      battery.charging = b.charging;
    };
    sync();
    b.addEventListener('levelchange', sync);
    b.addEventListener('chargingchange', sync);
  }).catch(() => {
    /* permission-policy can block it; the widget shows N/A */
  });
}
