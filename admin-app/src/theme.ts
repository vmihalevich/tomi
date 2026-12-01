export type Mode = 'auto' | 'light' | 'dark';

const KEY = 'tomi_admin_theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export function mode(): Mode {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export const resolved = (): 'light' | 'dark' => (mode() === 'auto' ? (media.matches ? 'dark' : 'light') : (mode() as 'light' | 'dark'));

/** CoreUI switches its whole palette off this attribute; everything else follows from it. */
export function applyTheme(): void {
  document.documentElement.dataset.coreuiTheme = resolved();
}

export function setMode(m: Mode): void {
  localStorage.setItem(KEY, m);
  applyTheme();
  for (const l of listeners) l();
}

/**
 * Charts paint their colours once, at construction — a theme flip has to rebuild them,
 * which is why the shell re-renders the active view instead of just swapping CSS.
 */
export function onThemeChange(fn: () => void): void {
  listeners.add(fn);
}

media.addEventListener('change', () => {
  if (mode() !== 'auto') return;
  applyTheme();
  for (const l of listeners) l();
});
