import { api } from '../api';
import { dt, num, usd } from '../format';
import { onCleanup } from '../lifecycle';
import type { RecentCall } from '../types';
import { card, emptyRow, esc, toast } from '../ui';
import type { Render } from './types';

const PAGE = 50;
/** The backend clamps `limit` at 200 and silently falls back to 50 above it. */
const MAX = 200;

/** Client-side filters over the last N events; the live toggle polls while the view lives. */
export const activity: Render = async (root) => {
  let events: RecentCall[] = [];
  let status: 'all' | 'ok' | 'failed' = 'all';
  let model = '';
  let who = '';
  let limit = PAGE;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = (): void => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  // leaving the view must stop the polling; nothing else notices the interval is orphaned
  onCleanup(stop);

  const visible = (): RecentCall[] =>
    events.filter(
      (e) =>
        (status === 'all' || (status === 'ok') === Boolean(e.ok)) &&
        (!model || e.model_id === model) &&
        (!who || e.email.toLowerCase().includes(who)),
    );

  const rows = (): string => {
    const list = visible();
    return list.length
      ? list
          .map(
            (e) => `<tr>
              <td class="text-body-secondary small text-nowrap">${esc(dt(e.created_at))}</td>
              <td>${esc(e.email)}</td>
              <td class="small">${esc(e.model_id)}${e.kind !== 'chat' ? ` <span class="badge text-bg-secondary">${esc(e.kind)}</span>` : ''}</td>
              <td class="text-end num">${num(e.in_tokens)}</td>
              <td class="text-end num">${num(e.out_tokens)}</td>
              <td class="text-end num">${esc(usd(Number(e.cost_micros)))}${e.estimated ? ' <span class="badge text-bg-warning" data-tip="provider reported no usage; billed on a deliberately high estimate">est</span>' : ''}</td>
              <td class="text-end num text-body-secondary">${e.latency_ms == null ? '—' : `${num(e.latency_ms)} ms`}</td>
              <td>${e.ok ? '<span class="badge text-bg-success">ok</span>' : `<span class="badge text-bg-danger" data-tip="${esc(e.error ?? '')}">failed</span>`}</td>
            </tr>`,
          )
          .join('')
      : emptyRow(8, 'nothing matches');
  };

  root.innerHTML = card(
    'Recent calls',
    `<div class="row g-2 mb-3 align-items-center">
      <div class="col-6 col-md-2"><select id="fstatus" class="form-select form-select-sm">
        <option value="all">all calls</option><option value="ok">ok only</option><option value="failed">failed only</option>
      </select></div>
      <div class="col-6 col-md-3"><select id="fmodel" class="form-select form-select-sm"><option value="">all models</option></select></div>
      <div class="col-12 col-md-4"><input id="fwho" class="form-control form-control-sm" placeholder="filter by email…"></div>
      <div class="col-12 col-md-3 d-flex justify-content-md-end">
        <div class="form-check form-switch mb-0">
          <input class="form-check-input" type="checkbox" id="flive">
          <label class="form-check-label small" for="flive">live (5s)</label>
        </div>
      </div>
    </div>
    <div class="table-responsive"><table class="table table-sm align-middle mb-0">
      <thead><tr>
        <th>When</th><th>User</th><th>Model</th><th class="text-end">In</th><th class="text-end">Out</th>
        <th class="text-end">Cost</th><th class="text-end">Latency</th><th>Status</th>
      </tr></thead>
      <tbody id="arows"></tbody>
    </table></div>
    <div id="afoot" class="d-flex align-items-center gap-3 mt-3 small text-body-secondary"></div>`,
  );

  const body = root.querySelector<HTMLElement>('#arows')!;
  const foot = root.querySelector<HTMLElement>('#afoot')!;
  const modelSel = root.querySelector<HTMLSelectElement>('#fmodel')!;

  const redraw = (): void => {
    body.innerHTML = rows();
    const capped = events.length >= MAX;
    foot.innerHTML = `<span>Showing ${visible().length} of ${events.length} loaded call(s)${capped ? ` — the API returns at most ${MAX} rows per request` : ''}.</span>
      ${!capped && events.length >= limit ? '<button class="btn btn-sm btn-outline-secondary" id="more-calls" type="button">Load more</button>' : ''}`;
    const more = foot.querySelector<HTMLButtonElement>('#more-calls');
    if (more)
      more.onclick = () => {
        limit = Math.min(MAX, limit + PAGE);
        void refresh();
      };
  };

  const refresh = async (): Promise<void> => {
    events = await api<RecentCall[]>(`/api/admin/usage/recent?limit=${limit}`);
    redraw();

    const models = [...new Set(events.map((e) => e.model_id))].sort();
    if (modelSel.options.length !== models.length + 1) {
      modelSel.innerHTML =
        '<option value="">all models</option>' +
        models.map((m) => `<option value="${esc(m)}"${m === model ? ' selected' : ''}>${esc(m)}</option>`).join('');
    }
  };

  root.querySelector<HTMLSelectElement>('#fstatus')!.onchange = (e) => {
    status = (e.target as HTMLSelectElement).value as typeof status;
    redraw();
  };
  modelSel.onchange = (e) => {
    model = (e.target as HTMLSelectElement).value;
    redraw();
  };
  root.querySelector<HTMLInputElement>('#fwho')!.oninput = (e) => {
    who = (e.target as HTMLInputElement).value.trim().toLowerCase();
    redraw();
  };
  const live = root.querySelector<HTMLInputElement>('#flive')!;
  live.onchange = () => {
    stop();
    if (!live.checked) return;
    timer = setInterval(() => {
      // a poll that fails silently looks exactly like a quiet service
      void refresh().catch((e: unknown) => {
        stop();
        live.checked = false;
        toast((e as Error).message);
      });
    }, 5000);
  };

  await refresh();
};
