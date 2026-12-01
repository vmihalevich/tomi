import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartConfiguration,
  type ChartOptions,
  type ChartType,
} from 'chart.js';
import { esc } from './ui';

// only what the panel draws: chart.js/auto would pull in every controller and scale
Chart.register(
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Filler,
  Legend,
  Tooltip,
);

Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
Chart.defaults.font.size = 11;
Chart.defaults.animation = false;

/**
 * Live instances, keyed by canvas id.
 *
 * Views own their markup and rewrite it wholesale, so the same id is legitimately mounted
 * again and again. Anything already under that key is destroyed first — a second Chart on
 * a fresh canvas while the old instance still listens is the classic double-render.
 */
const live = new Map<string, { destroy: () => void }>();

export function destroyCharts(): void {
  for (const c of live.values()) c.destroy();
  live.clear();
}

function mount(id: string, config: ChartConfiguration): void {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLCanvasElement)) return;
  live.get(id)?.destroy();
  live.set(id, new Chart(el, config));
}

export type Fmt = (n: number) => string;

export interface Series {
  label: string;
  data: (number | null)[];
  /** overrides the palette slot — for status colours (failures red, ok green) */
  color?: string;
  dashed?: boolean;
}

interface Palette {
  tick: string;
  grid: string;
  series: string[];
  ok: string;
  warn: string;
  bad: string;
}

const cssVar = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Colours come from CSS custom properties, defined once per colour mode.
 *
 * Chart.js has no idea a theme exists — it bakes whatever colour it was handed at
 * construction into the canvas. Reading the variables at mount time keeps the two themes
 * from drifting apart and keeps every colour decision in the stylesheet.
 */
export function palette(): Palette {
  return {
    tick: cssVar('--ad-chart-tick'),
    grid: cssVar('--ad-chart-grid'),
    series: [1, 2, 3, 4, 5, 6].map((i) => cssVar(`--ad-c${i}`)),
    ok: cssVar('--ad-ok'),
    warn: cssVar('--ad-warn'),
    bad: cssVar('--ad-bad'),
  };
}

/** #rrggbb → rgba(), for fills that must not hide the line above them. */
export function fade(hex: string, alpha: number): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

interface Opts {
  fmt?: Fmt;
  stacked?: boolean;
  legend?: boolean;
  /** drop the value axis — for panels too short to carry one */
  bare?: boolean;
}

function baseOptions(p: Palette, o: Opts, horizontal = false): ChartOptions {
  const fmt = o.fmt ?? ((n: number): string => n.toLocaleString());
  const valueAxis = {
    stacked: o.stacked ?? false,
    display: !o.bare,
    beginAtZero: true,
    border: { display: false },
    grid: { color: p.grid, drawTicks: false },
    ticks: { color: p.tick, padding: 8, maxTicksLimit: 6, callback: (v: string | number): string => fmt(Number(v)) },
  };
  const labelAxis = {
    stacked: o.stacked ?? false,
    border: { color: p.grid },
    grid: { display: false },
    // a horizontal bar without its label is an anonymous bar, so only the time axis thins out
    ticks: { color: p.tick, maxRotation: 0, autoSkip: !horizontal, autoSkipPadding: 16 },
  };

  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        display: o.legend ?? true,
        position: 'bottom',
        labels: { color: p.tick, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'circle' },
      },
      tooltip: {
        callbacks: { label: (ctx): string => ` ${ctx.dataset.label ?? ''}: ${fmt(Number(ctx.raw ?? 0))}` },
      },
    },
    scales: horizontal ? { x: valueAxis, y: labelAxis } : { x: labelAxis, y: valueAxis },
  } as ChartOptions;
}

/** A sized, positioned box — Chart.js only fills a parent that has a height of its own. */
export const canvas = (id: string, height = 260): string =>
  `<div class="chart-box" style="height:${height}px"><canvas id="${esc(id)}"></canvas></div>`;

export function lineChart(id: string, labels: string[], series: Series[], opts: Opts & { area?: boolean } = {}): void {
  const p = palette();
  mount(id, {
    type: 'line',
    data: {
      labels,
      datasets: series.map((s, i) => {
        const c = s.color ?? p.series[i % p.series.length];
        return {
          label: s.label,
          data: s.data,
          borderColor: c,
          backgroundColor: opts.area ? fade(c, 0.16) : c,
          borderWidth: 2,
          borderDash: s.dashed ? [4, 4] : undefined,
          fill: opts.area ? 'origin' : false,
          tension: 0.25,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBorderWidth: 2,
        };
      }),
    },
    options: baseOptions(p, opts),
  });
}

export function barChart(id: string, labels: string[], series: Series[], opts: Opts & { horizontal?: boolean } = {}): void {
  const p = palette();
  mount(id, {
    type: 'bar',
    data: {
      labels,
      datasets: series.map((s, i) => ({
        label: s.label,
        data: s.data,
        backgroundColor: s.color ?? p.series[i % p.series.length],
        borderWidth: 0,
        borderRadius: 2,
        maxBarThickness: 44,
      })),
    },
    options: {
      ...baseOptions(p, opts, opts.horizontal),
      indexAxis: opts.horizontal ? 'y' : 'x',
    } as ChartOptions,
  });
}

export function doughnut(id: string, labels: string[], data: number[], opts: { fmt?: Fmt } = {}): void {
  const p = palette();
  const fmt = opts.fmt ?? ((n: number): string => n.toLocaleString());
  const total = data.reduce((a, b) => a + b, 0);
  mount(id, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data,
          backgroundColor: data.map((_, i) => p.series[i % p.series.length]),
          borderWidth: 0,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: {
          position: 'right',
          labels: { color: p.tick, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'circle' },
        },
        tooltip: {
          callbacks: {
            label: (ctx): string => {
              const v = Number(ctx.raw ?? 0);
              return ` ${ctx.label}: ${fmt(v)}${total ? ` (${((v / total) * 100).toFixed(1)}%)` : ''}`;
            },
          },
        },
      },
    } as ChartOptions<ChartType>,
  });
}
