import { api } from '../api';
import { barChart, canvas, palette } from '../charts';
import { num, pct, usd } from '../format';
import { shareBar, stat } from '../marks';
import type { MemoryStats } from '../types';
import { card, emptyRow, esc } from '../ui';
import type { Render } from './types';

export const memory: Render = async (root) => {
  const m = await api<MemoryStats>('/api/admin/memory/stats');
  const f = m.facts ?? {
    total: 0,
    live: 0,
    superseded: 0,
    expired: 0,
    pinned: 0,
    without_embedding: 0,
    avg_confidence: null,
  };
  const recall = m.recall ?? { retrievals: 0, ever_used: 0, ever_useful: 0 };
  const embedded = f.total - f.without_embedding;
  const p = palette();

  root.innerHTML = `
    <div class="row row-cols-2 row-cols-lg-5 g-3 mb-4">
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Facts</div><div class="kpi-value">${num(f.total)}</div>
        <div class="kpi-foot"><span class="kpi-sub">all time</span></div></div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Live</div><div class="kpi-value">${num(f.live)}</div>
        <div class="kpi-foot"><span class="kpi-sub">${pct(f.live, f.total)} of total</span></div></div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Superseded</div><div class="kpi-value">${num(f.superseded)}</div>
        <div class="kpi-foot"><span class="kpi-sub">${pct(f.superseded, f.total)} — revision rate</span></div></div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Expired</div><div class="kpi-value">${num(f.expired)}</div>
        <div class="kpi-foot"><span class="kpi-sub">past their valid_to</span></div></div></div></div>
      <div class="col"><div class="card h-100 kpi"><div class="card-body">
        <div class="kpi-label">Pinned</div><div class="kpi-value">${num(f.pinned)}</div>
        <div class="kpi-foot"><span class="kpi-sub">never decay</span></div></div></div></div>
    </div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-lg-7">${card(
        'Live facts by kind',
        canvas('ch-kinds', 300) +
          `<div class="table-responsive mt-3"><table class="table table-sm align-middle mb-0">
            <thead><tr><th>Kind</th><th class="text-end">Facts</th><th style="width:35%">Share</th></tr></thead>
            <tbody>${
              m.by_kind.length
                ? m.by_kind
                    .map(
                      (k) => `<tr><td>${esc(k.kind)}</td><td class="text-end num">${num(k.n)}</td>
                        <td>${shareBar(f.live ? k.n / f.live : 0)}<span class="ms-2 small text-body-secondary">${pct(k.n, f.live)}</span></td></tr>`,
                    )
                    .join('')
                : emptyRow(3, 'nothing extracted yet')
            }</tbody></table></div>`,
      )}</div>
      <div class="col-12 col-lg-5">
        ${card(
          'Retrieval',
          `${stat('Retrievals recorded', num(recall.retrievals))}
           ${stat('Facts ever retrieved', `${num(recall.ever_used)} · ${pct(recall.ever_used, f.total)}`, 'a fact that is never recalled is an expense, not a memory')}
           ${stat('Facts marked useful', `${num(recall.ever_useful)} · ${pct(recall.ever_useful, f.total)}`)}
           ${stat('Average confidence', f.avg_confidence == null ? '—' : f.avg_confidence.toFixed(2))}`,
        )}
        ${card(
          'Coverage & cost',
          `${stat('Embedding coverage', `${pct(embedded, f.total)} · ${num(embedded)} of ${num(f.total)}`, 'facts without an embedding can only be matched by kind, not by meaning')}
           ${stat('Users with memory', num(m.users?.with_memory ?? 0))}
           ${stat('Median facts per user', m.users?.median_per_user == null ? '—' : String(Math.round(Number(m.users.median_per_user))))}
           ${stat('Extract + embed, this month', `${usd(Number(m.cost?.month_micros ?? 0))} · ${num(m.cost?.calls ?? 0)} calls`)}`,
        )}
      </div>
    </div>`;

  barChart(
    'ch-kinds',
    m.by_kind.map((k) => k.kind),
    [{ label: 'Live facts', data: m.by_kind.map((k) => k.n), color: p.series[4] }],
    { legend: false, fmt: num },
  );
};
