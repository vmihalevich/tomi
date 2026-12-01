import { esc } from './ui';

export interface Range {
  from: string;
  to: string;
}

const KEY = 'tomi_admin_range';
const listeners = new Set<() => void>();

/**
 * Local calendar date, not toISOString().
 *
 * The server's windows are inclusive calendar days. Slicing a UTC ISO string hands the
 * backend yesterday for anyone west of Greenwich after their local midnight, and "today"
 * quietly comes back empty.
 */
const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const daysAgo = (n: number): string => iso(new Date(Date.now() - n * 86_400_000));

const valid = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function load(): Range {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const { from, to } = raw as Record<string, unknown>;
      if (valid(from) && valid(to)) return { from, to };
    }
  } catch {
    /* a corrupt preference is not worth an error screen */
  }
  return { from: daysAgo(29), to: iso(new Date()) };
}

let current = load();

export const getRange = (): Range => current;

/** Inclusive of both ends, which is how the backend reads it. */
export const rangeQs = (): string => `from=${current.from}&to=${current.to}`;

/** How many days the window covers — the hourly heatmap and cohort spans need a count. */
export const rangeDays = (): number =>
  Math.max(1, Math.round((Date.parse(current.to) - Date.parse(current.from)) / 86_400_000) + 1);

export function setRange(r: Range): void {
  if (!valid(r.from) || !valid(r.to)) return;
  current = r.from <= r.to ? r : { from: r.to, to: r.from };
  localStorage.setItem(KEY, JSON.stringify(current));
  for (const l of listeners) l();
}

export function onRangeChange(fn: () => void): void {
  listeners.add(fn);
}

const PRESETS: [string, number][] = [
  ['7d', 7],
  ['30d', 30],
  ['90d', 90],
];

export function rangePicker(): string {
  const active = PRESETS.find(([, n]) => current.from === daysAgo(n - 1) && current.to === iso(new Date()));
  return `<div class="range-picker d-flex align-items-center gap-2">
    <div class="btn-group btn-group-sm" role="group">
      ${PRESETS.map(
        ([label, n]) =>
          `<button type="button" class="btn btn-outline-secondary${active?.[0] === label ? ' active' : ''}" data-preset="${n}">${label}</button>`,
      ).join('')}
    </div>
    <input type="date" class="form-control form-control-sm range-from" value="${esc(current.from)}" max="${esc(current.to)}">
    <span class="text-body-secondary">→</span>
    <input type="date" class="form-control form-control-sm range-to" value="${esc(current.to)}" max="${esc(iso(new Date()))}">
  </div>`;
}

export function bindRangePicker(host: HTMLElement): void {
  host.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
    b.onclick = () => setRange({ from: daysAgo(Number(b.dataset.preset) - 1), to: iso(new Date()) });
  });
  const from = host.querySelector<HTMLInputElement>('.range-from');
  const to = host.querySelector<HTMLInputElement>('.range-to');
  if (from) from.onchange = () => setRange({ from: from.value, to: current.to });
  if (to) to.onchange = () => setRange({ from: current.from, to: to.value });
}
