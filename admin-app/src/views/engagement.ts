import { api } from '../api';
import { barChart, canvas, lineChart, palette } from '../charts';
import { dayLabel, num, usd } from '../format';
import { funnelBars, heatmap, retentionGrid } from '../marks';
import { rangeDays, rangeQs } from '../range';
import type { ActiveDay, FrequencyRow, Funnel, HourCell, RetentionRow, SessionStats } from '../types';
import { card, esc } from '../ui';
import type { Render } from './types';

const SPAN = 12;

export const engagement: Render = async (root) => {
  // the heatmap endpoint takes a day count, and refuses anything past 90
  const days = Math.min(90, rangeDays());
  const tz = -new Date().getTimezoneOffset();

  let cohort: 'week' | 'month' = 'week';

  const [active, freq, sessions, funnel, hourly] = await Promise.all([
    api<ActiveDay[]>(`/api/admin/analytics/active?${rangeQs()}`),
    api<FrequencyRow[]>(`/api/admin/analytics/frequency?${rangeQs()}`),
    api<SessionStats>(`/api/admin/analytics/sessions?${rangeQs()}`),
    api<Funnel>(`/api/admin/analytics/funnel?${rangeQs()}`),
    api<HourCell[]>(`/api/admin/usage/hourly?days=${days}&tz=${tz}`),
  ]);

  const p = palette();
  const labels = active.map((d) => dayLabel(d.day));

  const cohortButtons = `<div class="btn-group btn-group-sm">
      ${(['week', 'month'] as const)
        .map(
          (k) =>
            `<button type="button" class="btn btn-outline-secondary${k === cohort ? ' active' : ''}" data-cohort="${k}">${k}ly</button>`,
        )
        .join('')}
    </div>`;

  root.innerHTML = `
    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-8">${card('Active users', canvas('ch-active', 300))}</div>
      <div class="col-12 col-xl-4">${card(
        'Funnel',
        funnelBars([
          { label: 'Opened the app', value: funnel.visited },
          { label: 'Registered', value: funnel.registered },
          { label: 'Said something', value: funnel.spoke },
          { label: 'Came back another day', value: funnel.returned },
        ]) + '<p class="text-body-secondary small mt-3 mb-0">Registration onward counts only accounts created inside the window.</p>',
      )}</div>
    </div>

    <div id="ret-host">${card('Retention', '<p class="text-body-secondary mb-0">loading…</p>', { aside: cohortButtons })}</div>

    <div class="row g-0 gx-4">
      <div class="col-12 col-lg-6">${card(
        'Return frequency',
        canvas('ch-freq', 240) +
          '<p class="text-body-secondary small mt-2 mb-0">Days a person was active inside the window — the shape of habit, not its average.</p>',
      )}</div>
      <div class="col-12 col-lg-6">${card(
        'Session length',
        canvas('ch-sess', 240) +
          `<div class="d-flex gap-4 mt-2 small text-body-secondary">
            <span>median <b class="text-body">${sessions.median_minutes == null ? '—' : `${sessions.median_minutes.toFixed(1)} min`}</b></span>
            <span>avg messages <b class="text-body">${sessions.avg_messages == null ? '—' : sessions.avg_messages.toFixed(1)}</b></span>
          </div>
          <p class="text-body-secondary small mt-2 mb-0">First message to last: a lower bound, but one that exists for every session.</p>`,
      )}</div>
    </div>

    ${card(`Activity by hour · last ${days} days · your local time`, heatmap(hourly, usd))}`;

  lineChart('ch-active', labels, [
    { label: 'DAU', data: active.map((d) => d.dau) },
    { label: 'WAU', data: active.map((d) => d.wau) },
    { label: 'MAU', data: active.map((d) => d.mau) },
  ]);

  barChart(
    'ch-freq',
    freq.map((f) => `${f.days_active}d`),
    [{ label: 'Users', data: freq.map((f) => f.users), color: p.series[1] }],
    { legend: false, fmt: num },
  );

  barChart(
    'ch-sess',
    sessions.buckets.map((b) => b.bucket),
    [{ label: 'Sessions', data: sessions.buckets.map((b) => b.sessions), color: p.series[3] }],
    { legend: false, fmt: num },
  );

  const host = root.querySelector<HTMLElement>('#ret-host')!;

  const drawRetention = async (): Promise<void> => {
    host.innerHTML = card('Retention', '<p class="text-body-secondary mb-0">loading…</p>', { aside: cohortButtons });
    bindCohort();
    let rows: RetentionRow[];
    try {
      rows = await api<RetentionRow[]>(`/api/admin/analytics/retention?cohort=${cohort}&span=${SPAN}`);
    } catch (e) {
      host.innerHTML = card('Retention', `<div class="alert alert-danger mb-0 py-2 px-3 small">${esc((e as Error).message)}</div>`);
      return;
    }
    host.innerHTML = card(
      'Retention',
      retentionGrid(rows, cohort) +
        `<p class="text-body-secondary small mt-3 mb-0">Of the people who signed up in a ${cohort}, the share still making calls ${cohort}s later. Last ${SPAN} ${cohort}s.</p>`,
      { aside: cohortButtons },
    );
    bindCohort();
  };

  function bindCohort(): void {
    host.querySelectorAll<HTMLButtonElement>('[data-cohort]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cohort === cohort);
      b.onclick = () => {
        cohort = b.dataset.cohort === 'month' ? 'month' : 'week';
        void drawRetention();
      };
    });
  }

  await drawRetention();
};
