import { S } from '@/settings/store';
import { signedIn } from '@/ai/backend';
import { explainError } from '@/ai/client';
import { notes, addNote, removeNote, clearNotes, onMemoryChange } from '@/memory';
import {
  certainty, deleteSession, eraseMemory, exportMemory, forgetFact, listFacts, listSessions,
  pinFact, searchFacts, setMemoryMode,
  type Certainty, type Fact, type FactKind, type SessionRow,
} from '@/memory/server';
import type { MemoryMode } from '@/settings/types';
import { t, langTag, type TKey } from '@/i18n';
import { el } from '../dom';
import { icon } from '../icons';
import { setStatus } from '../status';
import { gridSelect, onRefresh } from '../controls';
import { startAuth } from '../onboarding';
import { closeCfg } from './panel';

/**
 * MEMORY: everything the app remembers, and every way to undo it.
 *
 * Nothing is fetched until the tab is opened — the panel is built at boot for every user,
 * and a memory list nobody looked at is not worth a round trip.
 */

const KIND_ORDER: FactKind[] = [
  'identity', 'boundary', 'style', 'relation', 'preference', 'project', 'event', 'state',
];

const KIND_LABEL: Record<FactKind, TKey> = {
  identity: 'mkIdentity',
  boundary: 'mkBoundary',
  relation: 'mkRelation',
  preference: 'mkPreference',
  project: 'mkProject',
  event: 'mkEvent',
  state: 'mkState',
  style: 'mkStyle',
};

const CERT_LABEL: Record<Certainty, TKey> = {
  sure: 'mcSure',
  likely: 'mcLikely',
  stale: 'mcStale',
};

const MODES: { k: MemoryMode; l: TKey; sub: TKey }[] = [
  { k: 'off', l: 'off', sub: 'memOffD' },
  { k: 'important', l: 'memImp', sub: 'memImpD' },
  { k: 'summary', l: 'memSum', sub: 'memSumD' },
  { k: 'full', l: 'memFull', sub: 'memFullD' },
];

let reload: () => void = () => {};

/** A small round action inside a list row; the label is for the tooltip and screen readers. */
function iconBtn(row: HTMLElement, name: 'star' | 'close', label: string, on = false): HTMLButtonElement {
  const b = el('button', `ibtn${name === 'close' ? ' danger' : ''}${on ? ' on' : ''}`, row);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.appendChild(icon(name, on));
  return b;
}

/** Called by the tab bar when MEMORY becomes visible. */
export function showMemory(): void {
  reload();
}

export function buildMemory(p: HTMLElement): void {
  buildMode(p);

  const gate = el('div', '', p);
  const server = el('div', '', p);
  server.style.cssText = 'display:flex;flex-direction:column;gap:20px';

  buildGate(gate);
  buildServer(server);

  let wasSignedIn = signedIn();
  onRefresh(() => {
    const inAccount = signedIn();
    gate.style.display = inAccount ? 'none' : '';
    server.style.display = inAccount ? '' : 'none';
    // signing in while the tab is open should fill it, not leave an empty list behind
    if (inAccount && !wasSignedIn) reload();
    wasSignedIn = inAccount;
  });

  buildLocal(p);
}

// ---- memory mode ----

function buildMode(p: HTMLElement): void {
  const box = el('div', '', p);
  // the status line under the dock is faded out while the panel is open, so a failure
  // here has to be said inside the panel or it is not said at all
  const err = el('div', 'cnote cerr', box);
  err.style.cssText = 'display:none;margin-bottom:6px';

  gridSelect(
    box,
    t('memMode'),
    MODES.map((m) => ({ k: m.k, l: t(m.l), sub: t(m.sub) })),
    () => S.memMode,
    (v) => {
      err.style.display = 'none';
      void setMemoryMode(v).catch((e: unknown) => {
        const m = explainError(e);
        err.textContent = `${t('error')}: ${t(m.key, m.params)}`;
        err.style.display = '';
      });
    },
  );
}

// ---- signed out ----

function buildGate(box: HTMLElement): void {
  el('div', 'cnote chint', box, t('memNeedAcc'));
  const b = el('button', 'cbtn cgap', box, t('login'));
  b.onclick = () => {
    closeCfg();
    startAuth();
  };
}

// ---- server facts, sessions, export, erase ----

function buildServer(box: HTMLElement): void {
  const err = el('div', 'cnote cerr', box);
  err.style.display = 'none';

  const factsBox = el('div', '', box);
  el('label', 'glabel', factsBox, t('memFacts'));

  const search = el('input', 'cinp', factsBox);
  search.placeholder = t('memSearchPh');

  const list = el('div', 'clist', factsBox);
  list.style.marginTop = '10px';

  const sessBox = el('div', '', box);
  el('label', 'glabel', sessBox, t('memSessions'));
  const sessions = el('div', 'clist', sessBox);

  const fail = (e: unknown): void => {
    const m = explainError(e);
    err.textContent = `${t('error')}: ${t(m.key, m.params)}`;
    err.style.display = '';
    if (m.detail) console.warn('[tomi] memory:', m.detail);
  };

  const renderFacts = (facts: Fact[]): void => {
    list.innerHTML = '';
    if (!facts.length) {
      el('div', 'cnote', list, t('memNone'));
      return;
    }
    // search results are ranked, and re-grouping them would throw that ranking away
    const groups: [FactKind | null, Fact[]][] = search.value.trim()
      ? [[null, facts]]
      : KIND_ORDER
          .map((k): [FactKind | null, Fact[]] => [k, facts.filter((f) => f.kind === k)])
          .filter(([, items]) => items.length);

    for (const [kind, items] of groups) {
      if (kind) el('div', 'glabel', list, t(KIND_LABEL[kind])).style.marginTop = '12px';
      for (const f of items) factRow(list, f);
    }
  };

  const factRow = (parent: HTMLElement, f: Fact): void => {
    const row = el('div', 'tgl static', parent);
    row.title = f.subject;

    el('span', 'txt', row, f.content).dataset.raw = '';
    el('span', 'meta', row, t(CERT_LABEL[certainty(f)]));

    const pin = iconBtn(row, 'star', t('memPin'), f.pinned);
    pin.setAttribute('aria-pressed', String(f.pinned));
    pin.onclick = () => run(pinFact(f.id, !f.pinned));

    iconBtn(row, 'close', t('memForget')).onclick = () => run(forgetFact(f.id));
  };

  const renderSessions = (rows: SessionRow[]): void => {
    sessions.innerHTML = '';
    if (!rows.length) {
      el('div', 'cnote', sessions, t('memNone'));
      return;
    }
    for (const s of rows) {
      const row = el('div', 'tgl static', sessions);
      el('span', 'txt', row, sessionLabel(s));
      if (!s.ended_at) el('span', 'live', row, t('memLive'));
      iconBtn(row, 'close', t('memForget')).onclick = () => run(deleteSession(s.id));
    }
  };

  const load = (): void => {
    if (!signedIn()) return;
    const query = search.value.trim();
    (query ? searchFacts(query) : listFacts())
      .then((facts) => {
        err.style.display = 'none';
        renderFacts(facts);
      })
      .catch(fail);
    listSessions().then(renderSessions).catch(fail);
  };
  reload = load;

  /** Any change of the server's mind is only believable once re-read from the server. */
  const run = (work: Promise<unknown>): void => {
    work.then(load).catch(fail);
  };

  let debounce: ReturnType<typeof setTimeout> | null = null;
  search.oninput = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(load, 300);
  };
  search.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (debounce) clearTimeout(debounce);
    load();
  };

  buildTools(box, fail, load);
}

function sessionLabel(s: SessionRow): string {
  const started = new Date(s.started_at);
  const day = started.toLocaleString(langTag(), { dateStyle: 'medium', timeStyle: 'short' });
  if (!s.ended_at) return day;
  const ended = new Date(s.ended_at).toLocaleString(langTag(), { timeStyle: 'short' });
  return `${day} — ${ended}`;
}

function buildTools(box: HTMLElement, fail: (e: unknown) => void, load: () => void): void {
  const tools = el('div', '', box);

  const row = el('div', 'gs-grid c1', tools);
  const exp = el('button', '', row);
  exp.type = 'button';
  el('b', '', exp, t('memExport'));
  exp.onclick = () => {
    exportMemory()
      .then((dump) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' }),
        );
        a.download = 'tomi_memory.json';
        a.click();
      })
      .catch(fail);
  };

  // erase is irreversible, so the first press only asks; it re-arms itself after a while
  // in case the panel is left open and the second press lands by accident
  const warn = el('div', 'cnote cerr', tools, t('memEraseQ'));
  warn.style.cssText = 'margin-top:10px;display:none';

  const erase = el('button', 'reset cgap', tools, t('memErase'));
  const done = el('div', 'cnote cok', tools, t('memErased'));
  done.style.cssText = 'margin-top:6px;display:none';

  let armed: ReturnType<typeof setTimeout> | null = null;

  const disarm = (): void => {
    if (armed) clearTimeout(armed);
    armed = null;
    warn.style.display = 'none';
    erase.textContent = t('memErase');
  };

  erase.onclick = () => {
    done.style.display = 'none';
    if (!armed) {
      warn.style.display = '';
      erase.textContent = t('memEraseYes');
      armed = setTimeout(disarm, 8000);
      return;
    }
    disarm();
    eraseMemory()
      .then(() => {
        done.style.display = '';
        setStatus(t('memErased'), 4000);
        load();
      })
      .catch(fail);
  };
}

// ---- notes typed by hand ----

function buildLocal(p: HTMLElement): void {
  const box = el('div', '', p);
  el('label', 'glabel', box, t('memNotes'));
  el('div', 'cnote', box, t('memLocalNote')).style.marginBottom = '6px';

  const list = el('div', 'clist', box);

  const render = (): void => {
    list.innerHTML = '';
    for (const m of notes()) {
      const row = el('div', 'tgl static', list);
      el('span', 'txt', row, m).dataset.raw = '';
      const x = iconBtn(row, 'close', t('memForget'));
      x.onclick = (ev) => {
        ev.stopPropagation();
        removeNote(m);
      };
    }
  };
  render();
  onMemoryChange(render);

  const add = el('input', 'cinp', box);
  add.placeholder = t('memAdd');
  add.maxLength = 400; // the server refuses a longer note, and then refuses every chat after it
  add.style.marginTop = '8px';
  add.onkeydown = (e) => {
    if (e.key !== 'Enter' || !add.value.trim()) return;
    addNote(add.value.trim());
    add.value = '';
  };

  const clr = el('button', 'reset cgap', box, t('memClear'));
  clr.onclick = clearNotes;
}
