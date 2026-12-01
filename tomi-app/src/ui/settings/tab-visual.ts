import { S, save, setTheme } from '@/settings/store';
import { THEMES } from '@/config/themes';
import { t } from '@/i18n';
import { setRes } from '@/core/grid';
import { RES_STEPS } from '@/settings/types';
import { el } from '../dom';
import { gridSelect, toggle, palette, onRefresh, refreshControls, fillRange, readout } from '../controls';

const SWATCHES = ['#35f2d3', '#45ff70', '#ff4d4d', '#ffffff', '#ffe74d', '#ff4dff', '#ffa64d'];

/** DISPLAY: the pixel grid, its glow and the two CRT filters. */
export function buildDisplay(p: HTMLElement): void {
  const idx = () => Math.max(0, RES_STEPS.indexOf(S.res));
  const fmt = (i: number) => (RES_STEPS[i] === 0 ? t('max') : String(RES_STEPS[i]));

  const w = el('div', 'rng', p);
  const top = el('div', 'top', w);
  el('span', '', top, t('gridRes'));
  const val = readout(top);
  const inp = el('input', '', w);
  inp.type = 'range';
  inp.min = '0';
  inp.max = String(RES_STEPS.length - 1);
  inp.step = '1';
  inp.value = String(idx());
  val(fmt(idx()));
  inp.oninput = () => {
    setRes(RES_STEPS[Number(inp.value)]);
    val(fmt(Number(inp.value)));
    fillRange(inp);
    refreshControls();
  };
  onRefresh(() => {
    inp.value = String(idx());
    val(fmt(idx()));
    fillRange(inp);
  });

  // dot shape and the unlit panel only exist while there is a grid, so MAX — the setting most
  // people run — hides them and the pane stays short; the slider above brings them back
  const cells = el('div', '', p);
  gridSelect(cells, t('pixGeo'),
    [{ k: 'round' as const, l: 'Soft' }, { k: 'square' as const, l: 'Block' }, { k: 'circle' as const, l: 'Dot' }],
    () => S.pix, (v) => (S.pix = v), true);
  toggle(cells, t('bgGrid'), () => S.bg, (v) => (S.bg = v));
  onRefresh(() => (cells.hidden = !S.res));

  gridSelect(p, t('glow'),
    [{ k: 'off' as const, l: t('off') }, { k: 'pixels' as const, l: t('gPixels') },
     { k: 'emotion' as const, l: t('gEmotion') }, { k: 'custom' as const, l: t('gCustom') }],
    () => S.glowMode, (v) => (S.glowMode = v));

  const glowPal = palette(p, t('glowColor'), SWATCHES, () => S.glowCustom, (v) => {
    S.glowCustom = v;
    S.glowMode = 'custom';
  });
  onRefresh(() => (glowPal.style.display = S.glowMode === 'custom' ? '' : 'none'));

  const f = el('div', '', p);
  el('label', 'glabel', f, t('filters'));
  const g = el('div', 'gs-grid', f);
  for (const [label, key] of FILTERS) {
    const b = el('button', '', g);
    b.type = 'button';
    el('b', '', b, label);
    b.onclick = () => {
      S[key] = !S[key];
      save();
      refreshControls();
    };
    onRefresh(() => {
      b.classList.toggle('sel', S[key]);
      b.setAttribute('aria-pressed', String(S[key]));
    });
  }
}

const FILTERS = [['SCAN', 'scan'], ['VIGNETTE', 'vin']] as const;

/** COLORS: theme and pixel palette. */
export function buildColors(p: HTMLElement): void {
  gridSelect(p, t('theme'),
    (Object.keys(THEMES) as (keyof typeof THEMES)[]).map((n) => ({ k: n, l: n, led: THEMES[n][0] })),
    () => S.theme, (v) => setTheme(v), true);

  gridSelect(p, t('pixColor'),
    [{ k: 'standard' as const, l: t('standard'), sub: t('stdSub') },
     { k: 'emotion' as const, l: t('dynamic'), sub: t('byEmotion') },
     { k: 'custom' as const, l: t('gCustom'), sub: t('cstSub') }],
    () => S.pixMode, (v) => (S.pixMode = v), true);

  const pixPal = palette(p, t('activePix'), SWATCHES, () => S.pixCustom, (v) => {
    S.pixCustom = v;
    S.pixMode = 'custom';
  });
  onRefresh(() => (pixPal.style.display = S.pixMode === 'custom' ? '' : 'none'));

  const note = el('div', 'cnote', p, '');
  onRefresh(() => {
    note.textContent =
      S.pixMode === 'standard' ? t('stdNote') : S.pixMode === 'custom' ? t('cstNote') : t('dynNote');
  });
}
