import { api } from '../api';
import { canvas, barChart, lineChart, palette } from '../charts';
import { bytes, dayLabel, dt, num, pct, tokens, usd, usd2 } from '../format';
import { kpi } from '../marks';
import { rangeQs } from '../range';
import type { AnalyticsOverview, SeriesDay, StatsOverview, SystemStats } from '../types';
import { card, esc } from '../ui';
import type { Render } from './types';

/** A GiB of Postgres is not a problem, it is a moment to look at what is growing. */
const DB_WARN_BYTES = 1024 ** 3;

export const overview: Render = async (root) => {
  const [ov, series, stats, sys] = await Promise.all([
    api<AnalyticsOverview>(`/api/admin/analytics/overview?${rangeQs()}`),
    api<SeriesDay[]>(`/api/admin/analytics/series?${rangeQs()}`),
    api<StatsOverview>('/api/admin/stats'),
    api<SystemStats>('/api/admin/system'),
  ]);

  const c = ov.cards;
  const calls = c.ai_calls.value;
  const fails = c.ai_failures.value;
  const pending = sys.pending_reservations?.n ?? 0;
  const dbBytes = sys.db?.bytes ?? stats.db.bytes;

  const warn = (text: string, tone: 'warning' | 'danger' = 'warning'): string =>
    `<div class="alert alert-${tone} py-2 px-3 mb-2 small">${text}</div>`;

  const banners = [
    // First, and above the money ones: these say a feature is off, which is the kind of thing
    // an operator discovers months later from a user's complaint. The backend words them —
    // one predicate, one sentence, and the same sentence the boot log printed.
    ...sys.warnings.map((w) => warn(esc(w))),
    stats.stale_prices
      ? warn(
          `<b>${stats.stale_prices}</b> enabled model(s) carry a price never verified, or older than ${stats.price_stale_days} days. Every figure on this page is only as right as those prices — <a href="#models">check them</a>.`,
          'danger',
        )
      : '',
    stats.usage.estimated
      ? warn(
          `<b>${stats.usage.estimated}</b> call(s), all time, were billed on an estimate because the provider reported no usage. Estimates are deliberately high.`,
        )
      : '',
    pending
      ? warn(
          `<b>${pending}</b> reservation(s) still pending${sys.pending_reservations?.oldest ? `, oldest from ${esc(dt(sys.pending_reservations.oldest))}` : ''}. A reservation that never settled holds credits nobody spent.`,
        )
      : '',
    dbBytes > DB_WARN_BYTES
      ? warn(`Database is <b>${bytes(dbBytes)}</b>. <a href="#system">See what is taking the space</a>.`)
      : '',
  ].join('');

  const labels = series.map((d) => dayLabel(d.day));
  const p = palette();

  root.innerHTML = `
    ${banners}
    <div class="row row-cols-2 row-cols-lg-4 g-3 mb-4">
      ${kpi({ label: 'Active users', value: num(c.active_users.value), card: c.active_users })}
      ${kpi({ label: 'New users', value: num(c.new_users.value), card: c.new_users })}
      ${kpi({ label: 'Visitors', value: num(c.visitors.value), card: c.visitors, sub: 'distinct daily hashes' })}
      ${kpi({ label: 'Sessions', value: num(c.sessions.value), card: c.sessions })}
      ${kpi({ label: 'Messages', value: num(c.messages.value), card: c.messages })}
      ${kpi({ label: 'AI calls', value: num(calls), card: c.ai_calls })}
      ${kpi({
        label: 'Cost',
        value: usd(c.cost_micros.value),
        card: c.cost_micros,
        dir: 'neutral',
        sub: calls ? `${usd(Math.round(c.cost_micros.value / calls))} / call` : '',
      })}
      ${kpi({ label: 'Tokens', value: tokens(c.tokens.value), card: c.tokens, dir: 'neutral' })}
    </div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-7">${card('Activity', canvas('ch-activity', 280))}</div>
      <div class="col-12 col-xl-5">${card('Spend per day', canvas('ch-spend', 280))}</div>
    </div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-lg-4">
        ${card(
          'Reliability',
          `<div class="d-flex align-items-baseline gap-2">
             <span class="kpi-value ${fails ? 'text-danger' : ''}">${pct(fails, calls, 2)}</span>
             <span class="text-body-secondary small">failure rate</span>
           </div>
           <p class="text-body-secondary small mb-3">${num(fails)} failed of ${num(calls)} calls in this window.</p>
           <div class="stat"><span>Latency p50, last 7d</span><b>${stats.latency.p50 ?? '—'} ms</b></div>
           <div class="stat"><span>Latency p95, last 7d</span><b>${stats.latency.p95 ?? '—'} ms</b></div>
           <div class="stat"><span>Average</span><b>${stats.latency.avg ?? '—'} ms</b></div>`,
        )}
      </div>
      <div class="col-12 col-lg-8">
        ${card(
          'All time',
          `<div class="row row-cols-2 row-cols-md-4 g-3">
            <div class="col"><div class="kpi-label">Spend</div><div class="kpi-value">${usd(stats.usage.total_micros)}</div><div class="kpi-sub">${num(stats.usage.calls)} calls</div></div>
            <div class="col"><div class="kpi-label">This month</div><div class="kpi-value">${usd(stats.usage.month_micros)}</div><div class="kpi-sub">${tokens(stats.usage.month_in_tokens + stats.usage.month_out_tokens)} tokens</div></div>
            <div class="col"><div class="kpi-label">Users</div><div class="kpi-value">${num(stats.users.total)}</div><div class="kpi-sub">${stats.users.active_30d} active 30d${stats.users.disabled ? ` · ${stats.users.disabled} disabled` : ''}</div></div>
            <div class="col"><div class="kpi-label">Database</div><div class="kpi-value">${bytes(dbBytes)}</div><div class="kpi-sub">${num(stats.db.messages)} msgs · ${num(stats.db.usage_rows)} events</div></div>
          </div>`,
        )}
      </div>
    </div>`;

  lineChart('ch-activity', labels, [
    { label: 'Active users', data: series.map((d) => d.users_active) },
    { label: 'Messages', data: series.map((d) => d.messages) },
    { label: 'AI calls', data: series.map((d) => d.ai_calls) },
    { label: 'Failures', data: series.map((d) => d.ai_failures), color: p.bad, dashed: true },
  ]);

  barChart('ch-spend', labels, [{ label: 'Cost', data: series.map((d) => d.cost_micros), color: p.series[2] }], {
    fmt: usd2,
    legend: false,
  });
};
