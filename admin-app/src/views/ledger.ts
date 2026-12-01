import { api } from '../api';
import { dt, usd } from '../format';
import type { LedgerRow } from '../types';
import { card, emptyRow, esc } from '../ui';
import type { Render } from './types';

const PAGE = 50;

/** The money audit trail: every signup bonus, refill, charge, grant and deduction, newest first. */
export const ledger: Render = async (root) => {
  // Paged by the id of the last row shown, not by a growing limit.
  //
  // Re-fetching a bigger window each time meant the panel could never see past the API's
  // 200-row ceiling, and re-read everything it already had on the way there. The ledger
  // only grows at the head, so a cursor also cannot skip or repeat a row when a charge
  // lands between two clicks.
  const rows: LedgerRow[] = [];
  let exhausted = false;

  root.innerHTML = card(
    'Credit movements',
    `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
      <thead><tr><th>When</th><th>User</th><th class="text-end">Δ</th><th>Reason</th><th>Note</th><th>By</th></tr></thead>
      <tbody id="lrows"></tbody>
    </table></div>
    <div id="lfoot" class="d-flex align-items-center gap-3 mt-3 small text-body-secondary"></div>`,
  );

  const body = root.querySelector<HTMLElement>('#lrows')!;
  const foot = root.querySelector<HTMLElement>('#lfoot')!;

  const render = (): void => {
    body.innerHTML = rows.length
      ? rows
          .map(
            (e) => `<tr>
              <td class="text-body-secondary small text-nowrap">${esc(dt(e.created_at))}</td>
              <td>${esc(e.email)}</td>
              <td class="text-end num ${Number(e.delta_micros) < 0 ? 'text-danger' : 'text-success'}">${esc(usd(Number(e.delta_micros)))}</td>
              <td class="small text-body-secondary">${esc(e.reason)}</td>
              <td class="small text-body-secondary">${esc(e.note ?? '')}</td>
              <td class="small text-body-secondary">${esc(e.actor_email ?? '—')}</td>
            </tr>`,
          )
          .join('')
      : emptyRow(6, 'nothing yet');

    foot.innerHTML = `<span>Showing ${rows.length} movement(s)${exhausted ? ' — that is all of them' : ''}.</span>
      ${exhausted ? '' : '<button class="btn btn-sm btn-outline-secondary" id="more-ledger" type="button">Load more</button>'}`;
    const more = foot.querySelector<HTMLButtonElement>('#more-ledger');
    if (more) more.onclick = () => void loadMore();
  };

  const loadMore = async (): Promise<void> => {
    const cursor = rows.length ? `&before=${rows[rows.length - 1].id}` : '';
    const page = await api<LedgerRow[]>(`/api/admin/credits/recent?limit=${PAGE}${cursor}`);
    rows.push(...page);
    exhausted = page.length < PAGE;
    render();
  };

  await loadMore();
};
