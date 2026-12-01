import { dom } from './dom';

let timer: ReturnType<typeof setTimeout> | null = null;

/** Transient line above the input dock. `ms` omitted = stays until replaced or cleared. */
export function setStatus(msg = '', ms?: number): void {
  dom.status.textContent = msg;
  if (timer) clearTimeout(timer);
  if (msg && ms) {
    timer = setTimeout(() => {
      dom.status.textContent = '';
    }, ms);
  }
}
