/** Typed lookups so a renamed id fails at boot, not on first click. */
export function need<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the document`);
  return el as T;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  parent?: HTMLElement,
  text = '',
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  parent?.appendChild(n);
  return n;
}

export const dom = {
  get canvas() { return need<HTMLCanvasElement>('cvGrid'); },
  get status() { return need<HTMLDivElement>('status'); },
  get dock() { return need<HTMLDivElement>('dock'); },
  get qbar() { return need<HTMLDivElement>('qbar'); },
  get form() { return need<HTMLFormElement>('chatForm'); },
  get input() { return need<HTMLInputElement>('chatInput'); },
  get sendBtn() { return need<HTMLButtonElement>('sendBtn'); },
  get micBtn() { return need<HTMLButtonElement>('micBtn'); },
  get voiceDot() { return need<HTMLDivElement>('voiceDot'); },
  get btnCfg() { return need<HTMLButtonElement>('btnCfg'); },
  get btnVoice() { return need<HTMLButtonElement>('btnVoice'); },
  get btnDbg() { return need<HTMLButtonElement>('btnDbg'); },
  get lcd() { return need<HTMLDivElement>('lcd'); },
  get cfg() { return need<HTMLDivElement>('cfg'); },
  get dbg() { return need<HTMLDivElement>('dbg'); },
};
