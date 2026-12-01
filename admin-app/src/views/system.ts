import { api } from '../api';
import { barChart, canvas } from '../charts';
import { bytes, dt, duration, num, pct } from '../format';
import { shareBar, stat } from '../marks';
import type { SystemStats } from '../types';
import { card, emptyRow, esc } from '../ui';
import type { Render } from './types';

export const system: Render = async (root) => {
  const s = await api<SystemStats>('/api/admin/system');
  const dbBytes = s.db?.bytes ?? 0;
  const pending = s.pending_reservations?.n ?? 0;
  const top = s.tables.slice(0, 10);

  root.innerHTML = `
    ${
      pending
        ? `<div class="alert alert-warning py-2 px-3 small">
             <b>${pending}</b> pending reservation(s)${s.pending_reservations?.oldest ? `, oldest from ${esc(dt(s.pending_reservations.oldest))}` : ''}.
             A reservation is written when a call starts and settled when it answers — one that never settled
             holds credits the user never spent.
           </div>`
        : ''
    }
    <div class="row g-0 gx-4">
      <div class="col-12 col-lg-4">
        ${card(
          'Process',
          `${stat('Uptime', duration(s.uptime_seconds))}
           ${stat('Node', s.node)}
           ${stat('Resident memory', bytes(s.memory_rss_bytes))}
           ${stat('Sessions', `${num(s.sessions?.total ?? 0)} total · ${num(s.sessions?.open ?? 0)} open`)}
           ${stat('Pending reservations', num(pending))}`,
        )}
        ${card('Database', `${stat('Size on disk', bytes(dbBytes))}${stat('Tables', num(s.tables.length))}`)}
      </div>
      <div class="col-12 col-lg-8">
        ${card('Largest tables', canvas('ch-tables', 300))}
        ${card(
          'Tables',
          `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
            <thead><tr><th>Table</th><th class="text-end">Rows</th><th class="text-end">Size</th><th style="width:25%">Share</th></tr></thead>
            <tbody>${
              s.tables.length
                ? s.tables
                    .map(
                      (t) => `<tr>
                        <td><code>${esc(t.table)}</code></td>
                        <td class="text-end num">${num(Number(t.rows))}</td>
                        <td class="text-end num">${bytes(Number(t.bytes))}</td>
                        <td>${shareBar(dbBytes ? Number(t.bytes) / dbBytes : 0)}<span class="ms-2 small text-body-secondary">${pct(Number(t.bytes), dbBytes)}</span></td>
                      </tr>`,
                    )
                    .join('')
                : emptyRow(4)
            }</tbody>
          </table></div>
          <p class="text-body-secondary small mt-3 mb-0">Row counts come from the planner's statistics, so they are approximate between vacuums. Top 20 tables.</p>`,
        )}
      </div>
    </div>`;

  barChart(
    'ch-tables',
    top.map((t) => t.table),
    [{ label: 'Size', data: top.map((t) => Number(t.bytes)) }],
    { horizontal: true, legend: false, fmt: bytes },
  );
};
