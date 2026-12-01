import { api } from '../api';
import { barChart, canvas, doughnut } from '../charts';
import { num, pct } from '../format';
import { shareBar } from '../marks';
import { rangeQs } from '../range';
import type { GeoResponse } from '../types';
import { card, emptyRow, esc } from '../ui';
import type { Render } from './types';

/**
 * Country codes to names through the browser's own tables — no list to ship, no map tiles
 * to fetch. A locale that has no region names falls back to the bare code.
 */
const regionNames = ((): ((code: string) => string) => {
  try {
    const dn = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' });
    return (code) => dn.of(code) ?? code;
  } catch {
    return (code) => code;
  }
})();

export const geography: Render = async (root) => {
  const geo = await api<GeoResponse>(`/api/admin/analytics/geo?${rangeQs()}`);
  const totalVisitors = geo.countries.reduce((n, c) => n + c.visitors, 0);
  const top = geo.countries.slice(0, 10);

  root.innerHTML = `
    <div class="row g-0 gx-4">
      <div class="col-12 col-xl-7">
        ${card(
          'Countries',
          `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
            <thead><tr><th>Country</th><th class="text-end">Visitors</th><th class="text-end">Users</th><th style="width:28%">Share</th></tr></thead>
            <tbody>${
              geo.countries.length
                ? geo.countries
                    .map(
                      (c) => `<tr>
                        <td><span class="text-body-secondary me-2">${esc(c.country)}</span>${esc(regionNames(c.country))}</td>
                        <td class="text-end num">${num(c.visitors)}</td>
                        <td class="text-end num">${num(c.users)}</td>
                        <td>${shareBar(totalVisitors ? c.visitors / totalVisitors : 0)}<span class="ms-2 small text-body-secondary">${pct(c.visitors, totalVisitors)}</span></td>
                      </tr>`,
                    )
                    .join('')
                : emptyRow(4, 'no country data in this window')
            }</tbody>
          </table></div>
          <p class="text-body-secondary small mt-3 mb-0">A country code and nothing finer: an address is personal data, a country is not. Visitors are distinct daily hashes, so the same person on two days counts twice. Top 60 countries.</p>`,
        )}
      </div>
      <div class="col-12 col-xl-5">
        ${card('Top 10 by visitors', canvas('ch-geo', 320))}
        ${card('Platforms', canvas('ch-plat', 240))}
      </div>
    </div>

    ${card(
      'Referrers',
      `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
        <thead><tr><th>Host</th><th class="text-end">Visitors</th><th style="width:35%">Share</th></tr></thead>
        <tbody>${
          geo.referrers.length
            ? geo.referrers
                .map((r) => {
                  const share = totalVisitors ? r.visitors / totalVisitors : 0;
                  return `<tr>
                    <td>${esc(r.referrer_host)}</td>
                    <td class="text-end num">${num(r.visitors)}</td>
                    <td>${shareBar(share)}<span class="ms-2 small text-body-secondary">${pct(r.visitors, totalVisitors)}</span></td>
                  </tr>`;
                })
                .join('')
            : emptyRow(3, 'nobody arrived with a referrer in this window')
        }</tbody>
      </table></div>
      <p class="text-body-secondary small mt-3 mb-0">Host only — a full URL would be a browsing history. Top 30.</p>`,
    )}`;

  barChart(
    'ch-geo',
    top.map((c) => regionNames(c.country)),
    [{ label: 'Visitors', data: top.map((c) => c.visitors) }],
    { horizontal: true, legend: false, fmt: num },
  );

  doughnut(
    'ch-plat',
    geo.platforms.map((p) => p.platform),
    geo.platforms.map((p) => p.visitors),
    { fmt: num },
  );
};
