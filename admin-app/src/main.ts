import '@coreui/coreui/dist/css/coreui.min.css';
import './style.css';

import { API, ApiError, api, token } from './api';
import { icon } from './icons';
import { disposeView } from './lifecycle';
import { bindRangePicker, onRangeChange, rangePicker } from './range';
import { applyTheme, mode, onThemeChange, setMode, type Mode } from './theme';
import { esc, initTooltips, spinner } from './ui';
import {
  activity,
  ai,
  engagement,
  geography,
  ledger,
  memory,
  overview,
  settings,
  system,
  users,
  type Render,
} from './views';

interface Page {
  id: string;
  label: string;
  group: string;
  icon: string;
  render: Render;
  /** shows the date-range picker in the header, and repaints when the window changes */
  ranged?: boolean;
}

const PAGES: Page[] = [
  { id: 'overview', label: 'Overview', group: 'Analytics', icon: 'overview', render: overview, ranged: true },
  { id: 'engagement', label: 'Engagement', group: 'Analytics', icon: 'engagement', render: engagement, ranged: true },
  { id: 'geography', label: 'Geography', group: 'Analytics', icon: 'geography', render: geography, ranged: true },
  { id: 'ai', label: 'AI & costs', group: 'Analytics', icon: 'ai', render: ai, ranged: true },
  { id: 'memory', label: 'Memory', group: 'Analytics', icon: 'memory', render: memory },
  { id: 'users', label: 'Users', group: 'Operations', icon: 'users', render: users },
  { id: 'activity', label: 'Activity', group: 'Operations', icon: 'activity', render: activity },
  { id: 'ledger', label: 'Ledger', group: 'Operations', icon: 'ledger', render: ledger },
  { id: 'models', label: 'Models & limits', group: 'Operations', icon: 'models', render: settings },
  { id: 'system', label: 'System', group: 'Operations', icon: 'system', render: system },
];

const app = document.getElementById('app')!;
applyTheme();
initTooltips();

/**
 * The current shell's repaint, or null while the login screen is up.
 *
 * Registered once, here — a shell that subscribed on every sign-in would leave the
 * previous shell's closure listening to the same events, painting into a detached node.
 */
let repaint: (() => void) | null = null;
onRangeChange(() => repaint?.());
// Chart.js bakes its colours in at construction, so a theme flip needs a full repaint
onThemeChange(() => repaint?.());
window.addEventListener('hashchange', () => repaint?.());

function loginView(message = ''): void {
  repaint = null;
  disposeView();
  app.innerHTML = `
    <div class="login-wrap">
      <div class="card login-card">
        <div class="card-body p-4">
          <h1 class="h5 mb-1">Tomi Admin</h1>
          <p class="text-body-secondary small mb-4">Sign in with an admin account.</p>
          <input id="email" class="form-control mb-2" type="email" placeholder="email" autocomplete="username">
          <input id="pass" class="form-control mb-3" type="password" placeholder="password" autocomplete="current-password">
          <button class="btn btn-primary w-100" id="go" type="button">Sign in</button>
          <div class="text-danger small mt-3" id="err">${esc(message)}</div>
          <p class="text-body-secondary small mt-3 mb-0">
            Admin accounts are created from the server shell — the API cannot grant the role:<br>
            <code>npm run create-admin -- you@example.com 'password'</code>
          </p>
        </div>
      </div>
    </div>`;

  const err = document.getElementById('err')!;
  const submit = async (): Promise<void> => {
    const email = (document.getElementById('email') as HTMLInputElement).value.trim();
    const pass = (document.getElementById('pass') as HTMLInputElement).value;
    err.textContent = '';
    try {
      const r = await api<{ token: string; role: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password: pass }),
      });
      if (r.role !== 'admin') {
        err.textContent = 'this account is not an admin';
        return;
      }
      token.set(r.token);
      shell();
    } catch (e) {
      err.textContent = (e as Error).message;
    }
  };

  document.getElementById('go')!.onclick = () => void submit();
  document.getElementById('pass')!.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') void submit();
  });
}

function themeSwitch(): string {
  const m = mode();
  const btn = (id: Mode, ic: string, tip: string): string =>
    `<button type="button" class="btn btn-outline-secondary${m === id ? ' active' : ''}" data-mode="${id}" data-tip="${tip}">${icon(ic, 15)}</button>`;
  return `<div class="btn-group btn-group-sm">${btn('auto', 'auto', 'follow the system')}${btn('light', 'sun', 'light')}${btn('dark', 'moon', 'dark')}</div>`;
}

function shell(): void {
  const groups = [...new Set(PAGES.map((p) => p.group))];

  app.innerHTML = `
    <div class="sidebar sidebar-fixed" id="sidebar">
      <div class="sidebar-header border-bottom">
        <div class="sidebar-brand">TOMI <span class="text-body-secondary">ADMIN</span></div>
      </div>
      <ul class="sidebar-nav">
        ${groups
          .map(
            (g) =>
              `<li class="nav-title">${esc(g)}</li>` +
              PAGES.filter((p) => p.group === g)
                .map(
                  (p) =>
                    `<li class="nav-item"><a class="nav-link" href="#${p.id}" data-page="${p.id}">
                       <span class="nav-icon">${icon(p.icon)}</span>${esc(p.label)}</a></li>`,
                )
                .join(''),
          )
          .join('')}
      </ul>
    </div>
    <div class="sidebar-backdrop" id="backdrop"></div>

    <div class="wrapper d-flex flex-column min-vh-100">
      <header class="header header-sticky p-0">
        <div class="container-fluid border-bottom px-4 d-flex align-items-center gap-3 header-bar">
          <button class="header-toggler d-lg-none p-0 border-0 bg-transparent" id="menu" type="button" aria-label="menu">${icon('menu', 22)}</button>
          <h1 class="h6 mb-0 text-nowrap" id="page-title"></h1>
          <div class="ms-auto d-flex align-items-center gap-2 flex-wrap justify-content-end" id="tools"></div>
        </div>
      </header>
      <div class="body flex-grow-1 px-4 py-4">
        <div class="container-fluid px-0" id="main">${spinner}</div>
      </div>
      <footer class="footer px-4 py-3 text-body-secondary small d-flex justify-content-between">
        <span>Tomi Admin</span>
        <span>API: ${esc(API || 'same origin')}</span>
      </footer>
    </div>`;

  const main = document.getElementById('main')!;
  const title = document.getElementById('page-title')!;
  const tools = document.getElementById('tools')!;
  const sidebar = document.getElementById('sidebar')!;
  const backdrop = document.getElementById('backdrop')!;

  const closeSidebar = (): void => {
    sidebar.classList.remove('show');
    backdrop.classList.remove('show');
  };
  document.getElementById('menu')!.onclick = () => {
    sidebar.classList.toggle('show');
    backdrop.classList.toggle('show');
  };
  backdrop.onclick = closeSidebar;

  const current = (): Page => PAGES.find((p) => p.id === location.hash.slice(1)) ?? PAGES[0];

  const paint = async (): Promise<void> => {
    const page = current();
    closeSidebar();
    title.textContent = page.label;
    app.querySelectorAll<HTMLAnchorElement>('[data-page]').forEach((a) => {
      a.classList.toggle('active', a.dataset.page === page.id);
    });

    tools.innerHTML = `${page.ranged ? rangePicker() : ''}${themeSwitch()}
      <button class="btn btn-sm btn-outline-secondary" id="out" type="button" data-tip="sign out">${icon('logout', 15)}</button>`;
    bindRangePicker(tools);
    tools.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.onclick = () => setMode(b.dataset.mode as Mode);
    });
    document.getElementById('out')!.onclick = () => {
      token.clear();
      loginView();
    };

    // charts and timers from the previous page die here, before their canvases are replaced
    disposeView();
    main.innerHTML = spinner;
    try {
      await page.render(main);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
        token.clear();
        loginView('session expired, or this account is no longer an admin');
        return;
      }
      main.innerHTML = `<div class="alert alert-danger">${esc((e as Error).message)}</div>`;
    }
  };

  repaint = () => void paint();
  repaint();
}

let edgeTried = false;

/**
 * Behind the edge's passkey sign-in the backend hands out an admin token by itself, so the
 * password form is only for direct access. Tried once per page load.
 */
async function edgeSignIn(): Promise<boolean> {
  if (edgeTried) return false;
  edgeTried = true;
  try {
    token.set((await api<{ token: string }>('/api/edge-token', { method: 'POST' })).token);
    return true;
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  if (!token.get() && !(await edgeSignIn())) {
    loginView();
    return;
  }
  try {
    const me = await api<{ role: string }>('/api/me');
    if (me.role !== 'admin') {
      token.clear();
      loginView('this account is not an admin');
      return;
    }
    shell();
  } catch {
    token.clear();
    loginView(`cannot reach the backend at ${API || location.origin}`);
  }
}

void boot();
