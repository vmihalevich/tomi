/**
 * Escapes the single quote too. Every attribute in this file happens to use double quotes
 * today, so leaving `'` alone was safe — but apostrophes are legal in an email address
 * (o'brien@x.com), and the first single-quoted attribute anyone adds would turn that into
 * a hole. Cheaper to be correct now than to remember later.
 */
export const esc = (s: unknown): string =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/**
 * One floating tooltip for the whole app, driven by [data-tip] attributes.
 * Delegated, so views can re-render their HTML freely without re-wiring.
 * Chart.js draws its own; this covers the hand-built marks (heat cells, share bars).
 */
export function initTooltips(): void {
  const tip = document.createElement('div');
  tip.className = 'tip';
  document.body.appendChild(tip);

  let on = false;
  document.addEventListener('mouseover', (e) => {
    const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
    on = !!t;
    if (!t) {
      tip.style.display = 'none';
      return;
    }
    tip.textContent = t.dataset.tip ?? '';
    tip.style.display = 'block';
  });
  document.addEventListener('mousemove', (e) => {
    if (!on) return;
    const pad = 14;
    const w = tip.offsetWidth;
    const x = Math.min(e.clientX + pad, window.innerWidth - w - 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${e.clientY + pad}px`;
  });
}

type ToastKind = 'danger' | 'success';

/** Toasts stack in one fixed container so a burst of failures does not overwrite itself. */
function toastHost(): HTMLElement {
  let host = document.getElementById('toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    document.body.appendChild(host);
  }
  return host;
}

export function toast(message: string, kind: ToastKind = 'danger'): void {
  const el = document.createElement('div');
  el.className = `toast-line toast-${kind}`;
  el.innerHTML = `<span>${esc(message)}</span><button class="btn-close btn-close-white" aria-label="close"></button>`;
  const close = (): void => el.remove();
  el.querySelector('button')!.onclick = close;
  toastHost().appendChild(el);
  // errors are the reason this exists, so they stay long enough to be read and copied
  setTimeout(close, kind === 'danger' ? 9000 : 4000);
}

/**
 * Every mutation goes through here.
 *
 * The old panel awaited PATCH/POST bare: a rejected request became an unhandled rejection,
 * the redraw ran anyway, and the table came back showing the value the server had refused.
 * Failure now says so out loud and skips the redraw, so what is on screen is what is stored.
 */
export async function mutate(action: () => Promise<unknown>, after?: () => void | Promise<void>): Promise<boolean> {
  try {
    await action();
  } catch (e) {
    toast((e as Error).message);
    return false;
  }
  await after?.();
  return true;
}

export const spinner = '<div class="py-5 text-center text-body-secondary">loading…</div>';

/** A page section: heading, optional right-hand slot, body. */
export function card(title: string, body: string, opts: { aside?: string; cls?: string } = {}): string {
  return `<div class="card mb-4 ${opts.cls ?? ''}">
    <div class="card-header d-flex align-items-center justify-content-between gap-2">
      <span class="card-title-text">${esc(title)}</span>
      ${opts.aside ?? ''}
    </div>
    <div class="card-body">${body}</div>
  </div>`;
}

export const emptyRow = (cols: number, text = 'no data in this window'): string =>
  `<tr><td colspan="${cols}" class="text-body-secondary text-center py-4">${esc(text)}</td></tr>`;
