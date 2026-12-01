import { api } from '../api';
import { barChart, canvas, doughnut, palette } from '../charts';
import { dt, num, pct, perMTok, tokens, usd, usd2 } from '../format';
import { shareBar } from '../marks';
import { rangeQs } from '../range';
import type { ErrorRow, KindSpend, ModelRow, ModelUsage, StatsOverview } from '../types';
import { card, emptyRow, esc } from '../ui';
import type { Render } from './types';

const modelName = (m: ModelUsage): string => m.label ?? `${m.provider} / ${m.model_id}`;

export const ai: Render = async (root) => {
  const [usage, kinds, errors, models, stats] = await Promise.all([
    api<ModelUsage[]>(`/api/admin/ai/models?${rangeQs()}`),
    api<KindSpend[]>(`/api/admin/ai/kinds?${rangeQs()}`),
    api<ErrorRow[]>(`/api/admin/ai/errors?${rangeQs()}`),
    api<ModelRow[]>('/api/admin/models'),
    api<StatsOverview>('/api/admin/stats'),
  ]);

  const p = palette();
  const totalCost = usage.reduce((n, m) => n + Number(m.cost_micros), 0);
  const totalCalls = usage.reduce((n, m) => n + m.calls, 0);
  const totalFails = usage.reduce((n, m) => n + m.failures, 0);
  const top = usage.slice(0, 12);
  const totalSaved = usage.reduce((n, m) => n + Number(m.saved_micros), 0);
  const hitPct = (m: ModelUsage): string => (m.cache_hit_rate == null ? '—' : `${(m.cache_hit_rate * 100).toFixed(1)}%`);
  // provider-reported minus ours, over the calls the provider reported on
  const drift = (m: ModelUsage): string => {
    if (!m.provider_reported_calls) return '—';
    const d = Number(m.provider_cost_micros) - Number(m.our_cost_reported_micros);
    return `${usd(Number(m.provider_cost_micros))} vs ${usd(Number(m.our_cost_reported_micros))} (${d > 0 ? '+' : d < 0 ? '−' : ''}${usd(Math.abs(d))})`;
  };

  const axisTotals = usage.reduce(
    (a, m) => ({
      in: a.in + Number(m.in_tokens),
      out: a.out + Number(m.out_tokens),
      cr: a.cr + Number(m.cache_read_tokens),
      cw: a.cw + Number(m.cache_write_tokens),
    }),
    { in: 0, out: 0, cr: 0, cw: 0 },
  );

  root.innerHTML = `
    <div class="row row-cols-2 row-cols-lg-4 g-3 mb-4">
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Spend in window</div><div class="kpi-value">${usd(totalCost)}</div>
        <div class="kpi-foot"><span class="kpi-sub">${num(totalCalls)} calls · ${totalCalls ? usd(Math.round(totalCost / totalCalls)) : '—'} each</span></div>
      </div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Failures</div><div class="kpi-value${totalFails ? ' text-danger' : ''}">${num(totalFails)}</div>
        <div class="kpi-foot"><span class="kpi-sub">${pct(totalFails, totalCalls, 2)} of calls</span></div>
      </div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Latency p50 / p95</div><div class="kpi-value">${stats.latency.p50 ?? '—'}<small> / ${stats.latency.p95 ?? '—'} ms</small></div>
        <div class="kpi-foot"><span class="kpi-sub">all models, last 7 days</span></div>
      </div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Tokens</div><div class="kpi-value">${tokens(axisTotals.in + axisTotals.out + axisTotals.cr + axisTotals.cw)}</div>
        <div class="kpi-foot"><span class="kpi-sub">${tokens(axisTotals.cr)} read from cache · saved ${usd(totalSaved)}</span></div>
      </div></div></div>
    </div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-6">${card('Cost by model', canvas('ch-cost', 320))}</div>
      <div class="col-12 col-xl-6">${card(
        'Tokens by axis',
        canvas('ch-tok', 320) +
          '<p class="text-body-secondary small mt-2 mb-0">Cache reads bill at a fraction of the input price and cache writes at a premium; both have been recorded since the cache-pricing migration.</p>',
      )}</div>
    </div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-5">${card('Spend by kind', canvas('ch-kind', 260))}</div>
      <div class="col-12 col-xl-7">${card(
        'Kinds',
        `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead><tr><th>Kind</th><th class="text-end">Calls</th><th class="text-end">Tokens</th><th class="text-end">Cost</th><th style="width:22%">Share</th></tr></thead>
          <tbody>${
            kinds.length
              ? kinds
                  .map(
                    (k) => `<tr>
                      <td>${esc(k.kind)}</td>
                      <td class="text-end num">${num(k.calls)}</td>
                      <td class="text-end num">${num(Number(k.tokens))}</td>
                      <td class="text-end num">${usd(Number(k.cost_micros))}</td>
                      <td>${shareBar(totalCost ? Number(k.cost_micros) / totalCost : 0)}</td>
                    </tr>`,
                  )
                  .join('')
              : emptyRow(5)
          }</tbody>
        </table></div>`,
      )}</div>
    </div>

    ${card(
      'By model',
      `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
        <thead><tr>
          <th>Model</th><th class="text-end">Calls</th><th class="text-end">Failed</th><th class="text-end">Users</th>
          <th class="text-end">In</th><th class="text-end">Out</th><th class="text-end">Cache r/w</th>
          <th class="text-end">Cache hit</th><th class="text-end">Saved</th><th class="text-end">Provider vs ours</th>
          <th class="text-end">Avg latency</th><th class="text-end">Cost</th><th style="width:12%">Share</th>
        </tr></thead>
        <tbody>${
          usage.length
            ? usage
                .map(
                  (m) => `<tr>
                    <td><div>${esc(modelName(m))}</div><div class="small text-body-secondary">${esc(m.provider)} / ${esc(m.model_id)}${m.kind ? ` · ${esc(m.kind)}` : ''}</div></td>
                    <td class="text-end num">${num(m.calls)}</td>
                    <td class="text-end num${m.failures ? ' text-danger' : ''}">${num(m.failures)}</td>
                    <td class="text-end num">${num(m.users)}</td>
                    <td class="text-end num">${num(Number(m.in_tokens))}</td>
                    <td class="text-end num">${num(Number(m.out_tokens))}</td>
                    <td class="text-end num">${num(Number(m.cache_read_tokens))} / ${num(Number(m.cache_write_tokens))}</td>
                    <td class="text-end num" title="cached ${num(Number(m.cache_read_tokens))} · uncached ${num(Number(m.in_tokens))}">${hitPct(m)}</td>
                    <td class="text-end num">${usd(Number(m.saved_micros))}</td>
                    <td class="text-end num small text-nowrap">${drift(m)}</td>
                    <td class="text-end num">${m.avg_latency_ms == null ? '—' : `${num(m.avg_latency_ms)} ms`}</td>
                    <td class="text-end num">${usd(Number(m.cost_micros))}</td>
                    <td>${shareBar(totalCost ? Number(m.cost_micros) / totalCost : 0)}</td>
                  </tr>`,
                )
                .join('')
            : emptyRow(13)
        }</tbody>
      </table></div>`,
    )}

    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-7">${card(
        'Errors',
        `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead><tr><th>Model</th><th>Error</th><th class="text-end">Count</th><th class="text-end">Last seen</th></tr></thead>
          <tbody>${
            errors.length
              ? errors
                  .map(
                    (e) => `<tr>
                      <td class="text-nowrap small">${esc(e.provider)} / ${esc(e.model_id)}</td>
                      <td class="small"><code>${esc(e.error)}</code></td>
                      <td class="text-end num">${num(e.n)}</td>
                      <td class="text-end small text-body-secondary text-nowrap">${esc(dt(e.last_seen))}</td>
                    </tr>`,
                  )
                  .join('')
              : emptyRow(4, 'no failed calls in this window')
          }</tbody>
        </table></div>
        <p class="text-body-secondary small mt-3 mb-0">Grouped by the first 80 characters of the message; top 40 groups.</p>`,
      )}</div>
      <div class="col-12 col-xl-5">${card(
        'Prices',
        `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead><tr><th>Model</th><th class="text-end">In</th><th class="text-end">Out</th><th class="text-end">Checked</th></tr></thead>
          <tbody>${models
            .map(
              (m) => `<tr class="${m.enabled ? '' : 'opacity-50'}">
                <td>${esc(m.label)}</td>
                <td class="text-end num">${perMTok(m.price_in_micros_per_mtok)}</td>
                <td class="text-end num">${perMTok(m.price_out_micros_per_mtok)}</td>
                <td class="text-end">${
                  m.price_stale
                    ? `<span class="badge text-bg-danger">${m.price_checked_at ? 'stale' : 'never'}</span>`
                    : `<span class="text-body-secondary small">${esc(new Date(m.price_checked_at!).toLocaleDateString())}</span>`
                }</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>
        <p class="text-body-secondary small mt-3 mb-0">Per 1M tokens. A price older than ${stats.price_stale_days} days is flagged: every cost on this page is derived from it. Edit on <a href="#models">Models &amp; limits</a>.</p>`,
      )}</div>
    </div>`;

  barChart(
    'ch-cost',
    top.map(modelName),
    [{ label: 'Cost', data: top.map((m) => Number(m.cost_micros)) }],
    { horizontal: true, legend: false, fmt: usd2 },
  );

  barChart(
    'ch-tok',
    top.map(modelName),
    [
      { label: 'Input', data: top.map((m) => Number(m.in_tokens)), color: p.series[0] },
      { label: 'Output', data: top.map((m) => Number(m.out_tokens)), color: p.series[1] },
      { label: 'Cache read', data: top.map((m) => Number(m.cache_read_tokens)), color: p.series[2] },
      { label: 'Cache write', data: top.map((m) => Number(m.cache_write_tokens)), color: p.series[3] },
    ],
    { horizontal: true, stacked: true, fmt: tokens },
  );

  doughnut(
    'ch-kind',
    kinds.map((k) => k.kind),
    kinds.map((k) => Number(k.cost_micros)),
    { fmt: usd },
  );
};
