import { dom, el } from './dom';
import type { KeysRect } from '@/core/layout';

interface QuickButton {
  /** label */
  l: string;
  /** value submitted on click; defaults to the label */
  v?: string;
  /** run instead of submitting */
  fn?: () => void;
}

export interface CmdHint {
  c: string;
  d: string;
  arg?: boolean;
}

function submit(value: string): void {
  dom.input.value = value;
  dom.form.requestSubmit();
}

/**
 * Up to seven keys — the age question has six brackets and a skip — centred and wrapping;
 * one scrolling row on a phone (styles/dock.css).
 */
export function showQuick(items: QuickButton[]): void {
  const qbar = dom.qbar;
  qbar.classList.remove('cmdlist');
  qbar.innerHTML = '';

  const list = items.slice(0, 7);
  list.forEach((it, i) => {
    const b = el('button', '', qbar, it.l);
    b.type = 'button';
    b.style.setProperty('--i', String(i)); // stagger step for the entrance in dock.css
    b.onclick = () => {
      if (it.fn) it.fn();
      else submit(it.v ?? it.l);
    };
  });
  qbar.classList.add('on');
}

/** Telegram-style slash hints: command left, description right. */
export function showCmdList(defs: CmdHint[]): void {
  const qbar = dom.qbar;
  qbar.classList.add('cmdlist');
  qbar.innerHTML = '';

  for (const d of defs) {
    const b = el('button', '', qbar);
    el('span', 'c', b, d.c);
    el('span', 'd', b, d.d);
    b.onclick = () => {
      dom.input.value = d.c + (d.arg ? ' ' : '');
      dom.input.focus();
      dom.input.dispatchEvent(new Event('input'));
    };
  }
  qbar.classList.add('on');
}

let placed = '';
/**
 * Moves the keys into the reply column (`core/layout.ts` decides when and where) or back over
 * the input row. Called every frame; the DOM is touched only when the place changes.
 */
export function placeKeys(r: KeysRect | null): void {
  const s = dom.qbar.style;
  const key = r ? `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)}` : '';
  if (key === placed) return;
  placed = key;
  dom.qbar.classList.toggle('col', r !== null);
  s.left = r ? `${Math.round(r.x)}px` : '';
  s.top = r ? `${Math.round(r.y)}px` : '';
  s.width = r ? `${Math.round(r.w)}px` : '';
}

export function hideQuick(): void {
  dom.qbar.classList.remove('on');
  dom.qbar.innerHTML = '';
}
