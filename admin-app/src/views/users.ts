import { api, patchJson, postJson } from '../api';
import { dt, dtShort, num, usd, usd2 } from '../format';
import { icon } from '../icons';
import type { UserDetail, UserRow } from '../types';
import { card, emptyRow, esc, mutate, toast } from '../ui';
import type { Render } from './types';

const PAGE = 50;

/**
 * Where this user stands against the monthly allowance.
 *
 * Three numbers that only mean something together: what has been burned this month, what is
 * still on the balance, and when the counter rolls over. They do not have to add up to the
 * allowance — a grant moves the balance without touching the month's spend — so both are shown
 * rather than one being derived from the other.
 */
function allowanceHtml(d: UserDetail): string {
  const u = d.user;
  const renews = new Date(d.month.resets_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  if (u.unlimited) {
    return `<div class="small">
      <span class="badge text-bg-info">unlimited</span>
      burned ${esc(usd(Number(d.month.micros)))} over ${num(d.month.calls)} call(s) this month — no balance check, no rate limit.
    </div>`;
  }

  const cap = Number(u.monthly_cap_micros);
  const burned = Number(d.month.micros);
  const share = cap ? Math.round((burned * 100) / cap) : 0;
  const cls = share >= 100 ? 'danger' : share >= 80 ? 'warning' : 'primary';

  return `<div class="small mb-1">
      Burned <b>${esc(usd(burned))}</b> of the ${esc(usd2(cap))} monthly allowance${cap ? ` (${share}%)` : ''}
      · <b>${esc(usd(Number(u.credits_micros)))}</b> left on the balance
      · renews ${esc(renews)}
    </div>
    <div class="progress" style="height:6px">
      <div class="progress-bar bg-${cls}" style="width:${Math.min(100, share)}%"></div>
    </div>
    <div class="form-text small">${num(d.month.calls)} call(s) this month.</div>`;
}

/** The expandable per-user drawer: allowance, recent usage, ledger and a free-form grant. */
function drawerHtml(d: UserDetail): string {
  const u = d.user;
  return `<td colspan="7" class="drawer">
    <div class="row g-4">
      <div class="col-12">
        <h6 class="drawer-title">Allowance</h6>
        <div class="row g-3">
          <div class="col-12 col-md-5 col-xl-4">
            <div class="form-check form-switch">
              <input class="form-check-input dunlimited" type="checkbox" role="switch" id="unl-${u.id}"${u.unlimited ? ' checked' : ''}>
              <label class="form-check-label small" for="unl-${u.id}">Unlimited</label>
            </div>
            <div class="form-text small">
              A trusted account (owner, testers): no balance check and no rate limit.
            </div>
          </div>
          <div class="col-12 col-md-7 col-xl-8">${allowanceHtml(d)}</div>
        </div>
      </div>
      <div class="col-12 col-lg-6">
        <h6 class="drawer-title">Recent calls</h6>
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>When</th><th>Model</th><th class="text-end">In</th><th class="text-end">Out</th><th class="text-end">Cost</th><th></th></tr></thead>
          <tbody>${
            d.usage.length
              ? d.usage
                  .slice(0, 12)
                  .map(
                    (e) => `<tr>
                      <td class="text-body-secondary text-nowrap small">${esc(dtShort(e.created_at))}</td>
                      <td class="small">${esc(e.model_id)}${e.kind !== 'chat' ? ` <span class="badge text-bg-secondary">${esc(e.kind)}</span>` : ''}</td>
                      <td class="text-end num">${num(e.in_tokens)}</td>
                      <td class="text-end num">${num(e.out_tokens)}</td>
                      <td class="text-end num">${usd(Number(e.cost_micros))}</td>
                      <td>${e.ok ? '<span class="badge text-bg-success">ok</span>' : `<span class="badge text-bg-danger" data-tip="${esc(e.error ?? '')}">fail</span>`}</td>
                    </tr>`,
                  )
                  .join('')
              : emptyRow(6, 'no calls yet')
          }</tbody>
        </table></div>
      </div>
      <div class="col-12 col-lg-6">
        <h6 class="drawer-title">Credit ledger</h6>
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr><th>When</th><th class="text-end">Δ</th><th>Reason</th><th>Note</th></tr></thead>
          <tbody>${
            d.credits.length
              ? d.credits
                  .slice(0, 12)
                  .map(
                    (e) => `<tr>
                      <td class="text-body-secondary text-nowrap small">${esc(dtShort(e.created_at))}</td>
                      <td class="text-end num ${Number(e.delta_micros) < 0 ? 'text-danger' : 'text-success'}">${usd(Number(e.delta_micros))}</td>
                      <td class="small text-body-secondary">${esc(e.reason)}</td>
                      <td class="small text-body-secondary">${esc(e.note ?? '')}</td>
                    </tr>`,
                  )
                  .join('')
              : emptyRow(4, 'empty')
          }</tbody>
        </table></div>
        <div class="input-group input-group-sm mt-3" style="max-width:520px">
          <span class="input-group-text">$</span>
          <input class="form-control grant-amt num" placeholder="5.00" inputmode="decimal">
          <input class="form-control grant-note" placeholder="note (optional)" maxlength="200">
          <button class="btn btn-outline-success grant-add" type="button">Grant</button>
          <button class="btn btn-outline-danger grant-sub" type="button">Deduct</button>
        </div>
        <p class="text-body-secondary small mt-2 mb-0">
          Signed up ${esc(dt(u.created_at))} · role ${esc(u.role)}
          · limits ${u.unlimited ? 'none' : `${num(u.rpm_limit)}/min, ${num(u.rpd_limit)}/day`}
          · brain ${esc(u.preferred_model_label ?? 'the global default')}
        </p>
      </div>
    </div>
  </td>`;
}

export const users: Render = async (root) => {
  let query = '';
  const loaded: UserRow[] = [];
  let exhausted = false;
  let openId: number | null = null;

  root.innerHTML = card(
    'Users',
    `<div class="row g-2 mb-3">
      <div class="col-12 col-md-6 col-lg-4">
        <div class="input-group input-group-sm">
          <span class="input-group-text">${icon('search', 14)}</span>
          <input id="q" class="form-control" placeholder="search by email…" autocomplete="off">
        </div>
      </div>
    </div>
    <div class="table-responsive"><table class="table table-sm align-middle mb-0">
      <thead><tr>
        <th>Email</th><th>Access</th><th class="text-end">Credits</th>
        <th class="text-end">Spent (mo)</th><th class="text-end">Calls</th><th>Last seen</th><th></th>
      </tr></thead>
      <tbody id="urows"></tbody>
    </table></div>
    <div id="ufoot" class="d-flex align-items-center gap-3 mt-3 small text-body-secondary"></div>`,
  );

  const body = root.querySelector<HTMLElement>('#urows')!;
  const foot = root.querySelector<HTMLElement>('#ufoot')!;

  const draw = async (): Promise<void> => {
    // Offset, not an ever-growing limit: the list is ordered by spend, so an id cursor
    // would skip rows as the ordering shifts, and re-asking for a bigger window could never
    // see past the API's per-request ceiling.
    const page = await api<UserRow[]>(
      `/api/admin/users?q=${encodeURIComponent(query)}&limit=${PAGE}&offset=${loaded.length}`,
    );
    loaded.push(...page);
    exhausted = page.length < PAGE;
    const list = loaded;

    body.innerHTML = list.length
      ? list
          .map(
            (u) => `<tr data-id="${u.id}" class="urow">
              <td>
                ${esc(u.email)}
                ${u.role === 'admin' ? ' <span class="badge text-bg-warning">admin</span>' : ''}
                ${u.disabled ? ' <span class="badge text-bg-danger">disabled</span>' : ''}
              </td>
              <td>${u.unlimited ? '<span class="badge text-bg-info">unlimited</span>' : '<span class="text-body-secondary small">standard</span>'}</td>
              <td class="text-end num">${u.unlimited ? '∞' : esc(usd(Number(u.credits_micros)))}</td>
              <td class="text-end num">${esc(usd(Number(u.month_micros)))}</td>
              <td class="text-end num">${num(u.month_calls)}</td>
              <td class="text-body-secondary small text-nowrap">${esc(dtShort(u.last_seen_at))}</td>
              <td class="text-end text-nowrap">
                <button class="btn btn-sm btn-outline-secondary more" type="button">Details</button>
                <button class="btn btn-sm ${u.disabled ? 'btn-outline-success' : 'btn-outline-danger'} ban" type="button">${u.disabled ? 'Enable' : 'Disable'}</button>
              </td>
            </tr>`,
          )
          .join('')
      : emptyRow(7, query ? 'nobody matches that search' : 'no users yet');

    // The old table asked for 200 rows and said nothing when it got exactly 200 — a cap and
    // a complete list looked identical.
    foot.innerHTML = `<span>Showing ${list.length} user(s)${exhausted ? ' — that is all of them' : ''}.</span>
      ${exhausted ? '' : '<button class="btn btn-sm btn-outline-secondary" id="more-users" type="button">Load more</button>'}`;
    const more = foot.querySelector<HTMLButtonElement>('#more-users');
    if (more) more.onclick = () => void draw();

    body.querySelectorAll<HTMLTableRowElement>('tr.urow').forEach((tr) => {
      const id = Number(tr.dataset.id);

      tr.querySelector<HTMLButtonElement>('.ban')!.onclick = (e) => {
        const disable = (e.currentTarget as HTMLElement).textContent?.trim() === 'Disable';
        void mutate(() => patchJson(`/api/admin/users/${id}`, { disabled: disable }), draw);
      };

      tr.querySelector<HTMLButtonElement>('.more')!.onclick = () => void toggleDrawer(tr, id);
    });

    // a redraw (after a grant, say) must not close the drawer the admin is reading
    if (openId != null) {
      const tr = body.querySelector<HTMLTableRowElement>(`tr[data-id="${openId}"]`);
      openId = null;
      if (tr) void toggleDrawer(tr, Number(tr.dataset.id));
    }
  };

  const toggleDrawer = async (tr: HTMLTableRowElement, id: number): Promise<void> => {
    const already = tr.nextElementSibling?.classList.contains('drow');
    body.querySelectorAll('.drow').forEach((r) => r.remove());
    if (already) {
      openId = null;
      return;
    }

    let detail: UserDetail;
    try {
      detail = await api<UserDetail>(`/api/admin/users/${id}`);
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    openId = id;

    const row = document.createElement('tr');
    row.className = 'drow';
    row.innerHTML = drawerHtml(detail);
    tr.after(row);

    row.querySelector<HTMLInputElement>('.dunlimited')!.onchange = (e) => {
      const box = e.target as HTMLInputElement;
      const unlimited = box.checked;
      void mutate(() => patchJson(`/api/admin/users/${id}`, { unlimited }), draw).then((ok) => {
        if (!ok) box.checked = !unlimited;
      });
    };

    const amt = row.querySelector<HTMLInputElement>('.grant-amt')!;
    const note = row.querySelector<HTMLInputElement>('.grant-note')!;
    const grant = (sign: 1 | -1): void => {
      const v = Number(amt.value.replace(',', '.'));
      if (!Number.isFinite(v) || v <= 0) {
        amt.focus();
        return;
      }
      void mutate(
        () =>
          // dollars become integer micros exactly once, here, before they leave the page
          postJson(`/api/admin/users/${id}/credits`, {
            micros: sign * Math.round(v * 1e6),
            note: note.value.trim() || 'admin panel',
          }),
        draw,
      );
    };
    row.querySelector<HTMLButtonElement>('.grant-add')!.onclick = () => grant(1);
    row.querySelector<HTMLButtonElement>('.grant-sub')!.onclick = () => grant(-1);
  };

  const q = root.querySelector<HTMLInputElement>('#q')!;
  let t: ReturnType<typeof setTimeout>;
  q.oninput = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      query = q.value.trim();
      loaded.length = 0;
      exhausted = false;
      void draw();
    }, 250);
  };

  await draw();
};
