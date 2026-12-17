import { save } from '@/settings/store';
import { t } from '@/i18n';
import { el } from './dom';
import { soften } from './soft-case';

/**
 * Controls register a refresh callback instead of holding state. One `refresh()` after any
 * change re-syncs the whole panel — which is why a model-driven settings change lights up
 * the UI for free.
 */
const refreshers: (() => void)[] = [];
export function refreshControls(): void {
  for (const f of refreshers) f();
}
export function onRefresh(fn: () => void): void {
  refreshers.push(fn);
}

/** Open explanations, by label: some blocks are rebuilt on every refresh and must keep theirs. */
const openHelp = new Set<string>();
let helpId = 0;

/** The fold an explanation sits in; the stylesheet animates it open and shut. */
export function fold(parent: HTMLElement, texts: string[]): HTMLDivElement {
  const box = el('div', 'chelp', parent);
  box.id = `help${++helpId}`;
  const clip = el('div', 'clip', box);
  for (const s of texts) el('p', 'cnote', clip, s);
  return box;
}

export function helpButton(name: string): HTMLButtonElement {
  const b = el('button', 'qm');
  b.type = 'button';
  b.textContent = '?';
  b.setAttribute('aria-label', name ? `${t('ttHelp')}: ${soften(name)}` : t('ttHelp'));
  return b;
}

export function setHelp(b: HTMLButtonElement, box: HTMLElement, on: boolean): void {
  box.classList.toggle('open', on);
  b.setAttribute('aria-expanded', String(on));
  b.setAttribute('aria-controls', box.id);
}

/**
 * Put a "?" beside a block's label, with the explanation folded under it.
 * `block` is whatever holds the `.glabel` — the element `gridSelect` returns, or a box.
 */
export function help(block: HTMLElement, ...texts: string[]): HTMLDivElement {
  const label = block.querySelector<HTMLElement>('.glabel')!;
  const key = label.textContent ?? '';
  const b = helpButton(key);
  label.appendChild(b);
  const box = fold(block, texts);
  label.after(box);
  setHelp(b, box, openHelp.has(key));
  b.onclick = (e) => {
    e.preventDefault(); // the button sits in a <label>
    const on = !box.classList.contains('open');
    if (on) openHelp.add(key);
    else openHelp.delete(key);
    setHelp(b, box, on);
  };
  return box;
}

interface GridItem<T> {
  k: T;
  l: string;
  sub?: string;
  /** render the cell in this font family — used by the font picker */
  ff?: string;
  /** shown exactly as given — codes like EN, which sentence case would turn into "En" */
  raw?: boolean;
  /** a small LED in this colour ahead of the label — the theme picker */
  led?: string;
}

/**
 * A short choice reads as one segmented control; anything longer, or with a second line,
 * stays a grid of keys. Decided per language, since the labels are what has to fit.
 */
const isSeg = <T>(items: GridItem<T>[]): boolean =>
  items.length <= 4 &&
  items.every((it) => !it.sub && !it.ff && !it.led && it.l.length <= (items.length > 3 ? 8 : 14));

/** Grid of selectable cells, 2 or 3 per row, or a segmented control for a short choice. */
export function gridSelect<T>(
  parent: HTMLElement,
  label: string,
  items: GridItem<T>[],
  get: () => T,
  set: (v: T) => void,
  cols3 = false,
): HTMLDivElement {
  const w = el('div', '', parent);
  if (label) el('label', 'glabel', w, label);
  const g = el('div', isSeg(items) ? 'seg' : `gs-grid${cols3 ? ' c3' : ''}`, w);
  g.setAttribute('role', 'group');
  if (label) g.setAttribute('aria-label', label);

  const btns = items.map((it) => {
    const b = el('button', '', g);
    b.type = 'button';
    const name = el('b', '', b, it.l);
    if (it.led) {
      const led = el('i', 'led');
      led.style.background = it.led;
      led.style.color = it.led;
      name.prepend(led);
    }
    if (it.ff) b.style.fontFamily = it.ff;
    if (it.raw) b.dataset.raw = '';
    if (it.sub) el('small', '', b, it.sub);
    b.onclick = () => {
      set(it.k);
      save();
      refreshControls();
    };
    return { b, k: it.k };
  });

  onRefresh(() => {
    for (const { b, k } of btns) {
      const on = get() === k;
      b.classList.toggle('sel', on);
      // selection is colour-only otherwise, which says nothing to a screen reader
      b.setAttribute('aria-pressed', String(on));
    }
  });
  return w;
}

export function toggle(
  parent: HTMLElement,
  label: string,
  get: () => boolean,
  set: (v: boolean) => void,
): HTMLDivElement {
  const row = el('div', 'tgl', parent);
  // a div with an onclick is unreachable without a mouse; role + tabindex make it a real switch
  row.setAttribute('role', 'switch');
  row.tabIndex = 0;
  el('span', '', row, label);
  const tr = el('span', 'tr', row);
  el('span', 'th', tr);

  const flip = (): void => {
    set(!get());
    save();
    refreshControls();
  };
  row.onclick = flip;
  row.onkeydown = (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault(); // Space would scroll the panel
    flip();
  };

  onRefresh(() => {
    const on = get();
    row.classList.toggle('on', on);
    row.setAttribute('aria-checked', String(on));
  });
  return row;
}

export function range(
  parent: HTMLElement,
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  fmt: (v: number) => string,
): HTMLDivElement {
  const w = el('div', 'rng', parent);
  const top = el('div', 'top', w);
  el('span', '', top, label);
  const val = readout(top);

  const inp = el('input', '', w);
  inp.type = 'range';
  inp.min = String(min);
  inp.max = String(max);
  inp.step = String(step);
  inp.value = String(get());
  inp.oninput = () => {
    set(Number(inp.value));
    save();
    val(fmt(Number(inp.value)));
    fillRange(inp);
  };

  // the two ends, as bare numbers — a unit is already on the readout
  const ticks = el('div', 'ticks', w);
  ticks.setAttribute('aria-hidden', 'true');
  ticks.dataset.raw = '';
  const lo = el('span', '', ticks);
  const hi = el('span', '', ticks);
  const bare = (v: number): string => NUM_UNIT.exec(soften(fmt(v)))?.[1] ?? '';

  onRefresh(() => {
    inp.value = String(get());
    val(fmt(get()));
    fillRange(inp);
    lo.textContent = bare(Number(inp.min));
    hi.textContent = bare(Number(inp.max));
  });
  return w;
}

/** a number, then an optional unit: "160 сл/мин", "85%", "1.2×" — but not "毎分 160 語" */
const NUM_UNIT = /^([−+-]?\d[\d.,]*)\s*(.*)$/u;

/**
 * The value LCD of a range card. The number goes in the pixel face; a value that does not
 * start with a number is a word in any script, shown whole in the UI face.
 * Cased here as one string: split first, the unit would be recased as a phrase of its own.
 */
export function readout(parent: HTMLElement): (text: string) => void {
  const rd = el('span', 'rd', parent);
  rd.dataset.raw = '';
  const num = el('b', '', rd);
  const unit = el('small', '', rd);
  return (raw) => {
    const text = soften(raw);
    const m = NUM_UNIT.exec(text);
    rd.classList.toggle('txt', !m);
    num.textContent = m ? m[1] : text;
    unit.textContent = m ? m[2] : '';
  };
}

/** Paint the track up to the thumb; the stylesheet reads `--p`. */
export function fillRange(inp: HTMLInputElement): void {
  const min = Number(inp.min);
  const span = Number(inp.max) - min;
  const p = span > 0 ? ((Number(inp.value) - min) / span) * 100 : 0;
  inp.style.setProperty('--p', `${Math.max(0, Math.min(100, p)).toFixed(1)}%`);
}

/** Swatches plus a native colour picker for anything off-palette. */
export function palette(
  parent: HTMLElement,
  label: string,
  colors: string[],
  get: () => string,
  set: (v: string) => void,
): HTMLDivElement {
  const w = el('div', 'pal', parent);
  el('label', 'glabel', w, label);
  const sws = el('div', 'sws', w);

  const items = colors.map((hex) => {
    const s = el('button', 'sw', sws);
    s.type = 'button';
    s.style.background = hex;
    s.onclick = () => {
      set(hex);
      save();
      refreshControls();
    };
    return { s, hex };
  });

  const rb = el('label', 'sw rb', sws);
  const ci = el('input', '', rb);
  ci.type = 'color';
  ci.oninput = () => {
    set(ci.value);
    save();
    refreshControls();
  };

  onRefresh(() => {
    for (const { s, hex } of items) s.classList.toggle('sel', get() === hex);
    rb.classList.toggle('sel', !colors.includes(get()));
  });
  return w;
}

export function textInput(
  parent: HTMLElement,
  placeholder: string,
  get: () => string,
  set: (v: string) => void,
): HTMLInputElement {
  const i = el('input', 'cinp', parent);
  i.placeholder = placeholder;
  i.value = get();
  i.oninput = () => {
    set(i.value.trim());
    save();
  };
  // don't clobber what the user is typing when something else triggers a refresh
  onRefresh(() => {
    if (document.activeElement !== i) i.value = get();
  });
  return i;
}
