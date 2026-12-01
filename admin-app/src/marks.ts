import { esc } from './ui';
import { pct } from './format';
import type { HourCell, OverviewCard, RetentionRow } from './types';

/**
 * Marks drawn as plain HTML rather than on a canvas: KPI tiles, share bars, heat grids.
 * They reflow with the layout, print, and can be selected — which a canvas cannot.
 */

type Dir = 'up-good' | 'down-good' | 'neutral';

/**
 * The delta badge.
 *
 * A number without a comparison is decoration. When the previous window was empty there is
 * no percentage to give — saying "+100%" for the first user of the month is a lie, so it
 * says "new" instead.
 */
export function delta(card: OverviewCard, dir: Dir = 'up-good'): string {
  const { value, previous } = card;
  if (!previous) {
    return value
      ? '<span class="delta delta-flat" data-tip="nothing in the previous window">new</span>'
      : '<span class="delta delta-flat">—</span>';
  }
  const change = ((value - previous) / previous) * 100;
  const cls =
    Math.abs(change) < 0.05 || dir === 'neutral'
      ? 'delta-flat'
      : (change > 0) === (dir === 'up-good')
        ? 'delta-up'
        : 'delta-down';
  const sign = change > 0 ? '+' : '';
  return `<span class="delta ${cls}" data-tip="previous window: ${previous.toLocaleString()}">${sign}${change.toFixed(Math.abs(change) < 10 ? 1 : 0)}%</span>`;
}

export function kpi(opts: { label: string; value: string; card?: OverviewCard; dir?: Dir; sub?: string }): string {
  return `<div class="col">
    <div class="card h-100 kpi">
      <div class="card-body">
        <div class="kpi-label">${esc(opts.label)}</div>
        <div class="kpi-value">${esc(opts.value)}</div>
        <div class="kpi-foot">${opts.card ? delta(opts.card, opts.dir ?? 'up-good') : ''}${opts.sub ? `<span class="kpi-sub">${esc(opts.sub)}</span>` : ''}</div>
      </div>
    </div>
  </div>`;
}

/** Inline share bar for table rows: a thin track with a filled fraction. */
export const shareBar = (frac: number): string =>
  `<span class="share"><i style="width:${Math.min(100, Math.max(0, frac * 100)).toFixed(1)}%"></i></span>`;

/** Monday-first day-of-week × hour heatmap; alpha of one hue encodes magnitude. */
export function heatmap(rows: HourCell[], fmtCost: (m: number) => string): string {
  const grid: { calls: number; cost: number }[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ calls: 0, cost: 0 })),
  );
  for (const r of rows) grid[r.dow][r.hour] = { calls: r.calls, cost: Number(r.cost_micros) };
  const max = Math.max(1, ...rows.map((r) => r.calls));

  const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const order = [1, 2, 3, 4, 5, 6, 0];

  let out = '<div class="hm"><i></i>';
  for (let h = 0; h < 24; h++) out += `<span class="hl">${h % 6 === 0 ? String(h).padStart(2, '0') : ''}</span>`;
  for (const dow of order) {
    out += `<span class="dl">${DOWS[dow]}</span>`;
    for (let h = 0; h < 24; h++) {
      const c = grid[dow][h];
      const a = c.calls ? 0.16 + 0.84 * (c.calls / max) : 0.05;
      out += `<i class="cell" style="background:rgba(var(--ad-heat),${a.toFixed(3)})" data-tip="${DOWS[dow]} ${String(h).padStart(2, '0')}:00 · ${c.calls} calls · ${fmtCost(c.cost)}"></i>`;
    }
  }
  return `${out}</div>`;
}

/**
 * Retention as a heat grid: one row per cohort, one column per period since signup.
 *
 * Percentages, not counts — a 40-person cohort keeping 12 and a 400-person cohort keeping
 * 60 are 30% and 15%, and the raw numbers say the opposite of the truth.
 */
export function retentionGrid(rows: RetentionRow[], unit: 'week' | 'month'): string {
  if (!rows.length) return '<p class="text-body-secondary mb-0">no cohorts in range yet</p>';
  const span = Math.max(1, ...rows.map((r) => r.periods.length));
  const head = Array.from({ length: span }, (_, i) => `<th class="text-end">${unit[0]}${i}</th>`).join('');

  const body = rows
    .map((r) => {
      const cells = Array.from({ length: span }, (_, i) => {
        const n = r.periods[i];
        if (n == null) return '<td class="ret-empty"></td>';
        const share = r.size ? n / r.size : 0;
        // 0.10 keeps a 1% cell visible; below that the grid looks like it has holes
        const a = share ? 0.1 + 0.9 * share : 0;
        return `<td class="ret" style="background:rgba(var(--ad-heat),${a.toFixed(3)})" data-tip="${n} of ${r.size} users">${(share * 100).toFixed(0)}%</td>`;
      }).join('');
      return `<tr><td class="text-nowrap">${esc(r.cohort)}</td><td class="text-end text-body-secondary">${r.size}</td>${cells}</tr>`;
    })
    .join('');

  return `<div class="table-responsive"><table class="table table-sm align-middle ret-table mb-0">
    <thead><tr><th>Cohort</th><th class="text-end">Size</th>${head}</tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

/** The funnel, as stepped bars: each step is a share of the first, and of the step before. */
export function funnelBars(steps: { label: string; value: number }[]): string {
  const top = Math.max(1, steps[0]?.value ?? 0);
  return `<div class="funnel">${steps
    .map((s, i) => {
      const prev = i ? steps[i - 1].value : s.value;
      return `<div class="funnel-step">
        <div class="d-flex justify-content-between small">
          <span>${esc(s.label)}</span>
          <span class="text-body-secondary">${s.value.toLocaleString()} · ${pct(s.value, top)} of visits${i ? ` · ${pct(s.value, prev)} of previous` : ''}</span>
        </div>
        <div class="funnel-track"><i style="width:${((s.value / top) * 100).toFixed(1)}%"></i></div>
      </div>`;
    })
    .join('')}</div>`;
}

/** A label/value pair for the dense definition lists on System and Memory. */
export const stat = (label: string, value: string, tip?: string): string =>
  `<div class="stat"${tip ? ` data-tip="${esc(tip)}"` : ''}><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
