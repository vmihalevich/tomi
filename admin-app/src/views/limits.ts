import { api, patchJson } from '../api';
import { num } from '../format';
import type { Limits } from '../types';
import { card, esc, mutate, toast } from '../ui';
import type { Render } from './types';

const dollars = (micros: number): string => (micros / 1e6).toFixed(2);

/** One set of limits for every account; accounts marked unlimited skip all three. */
export const limits: Render = async (root) => {
  const draw = async (): Promise<void> => {
    const l = await api<Limits>('/api/admin/limits');

    const field = (label: string, control: string, hint: string): string =>
      `<div class="col-12 col-md-4">
        <label class="form-label small text-body-secondary mb-1">${esc(label)}</label>
        ${control}
        <div class="form-text small">${esc(hint)}</div>
      </div>`;

    root.innerHTML = card(
      'Limits',
      `<div class="row g-3">
        ${field(
          'Monthly credits, $',
          `<div class="input-group input-group-sm">
            <span class="input-group-text">$</span>
            <input class="form-control num credits" inputmode="decimal" value="${dollars(l.monthly_credits_micros)}">
          </div>`,
          'each balance is topped up to this on the 1st of the month',
        )}
        ${field(
          'Requests / minute',
          `<input class="form-control form-control-sm num rpm" inputmode="numeric" value="${l.rpm_limit}">`,
          `per user, 1–${num(1000)}; stops a burst`,
        )}
        ${field(
          'Requests / day',
          `<input class="form-control form-control-sm num rpd" inputmode="numeric" value="${l.rpd_limit}">`,
          `per user, 1–${num(100000)}; stops a slow drain`,
        )}
      </div>
      <div class="d-flex justify-content-end mt-3">
        <button class="btn btn-sm btn-outline-primary save" type="button">Save limits</button>
      </div>
      <p class="text-body-secondary small mt-3 mb-0">
        Changing the monthly credits does not move anybody's balance — the new amount arrives with the
        next refill; grant credits from a user's card to top someone up now.
      </p>`,
    );

    const input = (sel: string): HTMLInputElement => root.querySelector<HTMLInputElement>(sel)!;
    root.querySelector<HTMLButtonElement>('.save')!.onclick = () => {
      const usd = Number(input('.credits').value.replace(',', '.'));
      const rpm = Number(input('.rpm').value);
      const rpd = Number(input('.rpd').value);
      if (!Number.isFinite(usd) || usd < 0) {
        toast('monthly credits must be a non-negative amount');
        return;
      }
      if (!Number.isInteger(rpm) || rpm < 1 || rpm > 1000) {
        toast('requests per minute must be a whole number from 1 to 1000');
        return;
      }
      if (!Number.isInteger(rpd) || rpd < 1 || rpd > 100000) {
        toast('requests per day must be a whole number from 1 to 100000');
        return;
      }
      void mutate(
        () =>
          patchJson('/api/admin/limits', {
            // dollars become integer micros here, before they leave the page
            monthly_credits_micros: Math.round(usd * 1e6),
            rpm_limit: rpm,
            rpd_limit: rpd,
          }),
        async () => {
          toast('limits saved', 'success');
          await draw();
        },
      );
    };
  };

  await draw();
};
