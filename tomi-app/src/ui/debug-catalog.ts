import { S, save, setTheme } from '@/settings/store';
import { HEAD_KEYS } from '@/settings/types';
import { THEMES } from '@/config/themes';
import { EMOTION_NAMES, PROMPT_EMOTIONS, variantCount, pinVariant, clearVariantPin }
  from '@/face/emotions';
import { CHOREO_IDS } from '@/face/choreography';
import { OVERLAY_IDS } from '@/face/overlays';
import { claimFace } from '@/behaviour';
import { PRIORITY } from '@/behaviour/priority';
import { playChoreo, stopChoreo } from '@/behaviour/choreo';
import { claimOverlays, releaseOverlays, refreshOverlayGate } from '@/behaviour/overlay-channel';
import { overlayFamily } from '@/behaviour/overlay-families';
import { showScene, sceneIds } from '@/scenes';
import { ACTIVITY_IDS, startActivity, stopActivity } from '@/scenes/activities';
import { SOUND_NAMES, playSnd } from '@/audio/sounds';
import { app } from '@/app/state';
import { setStatus } from './status';
import { hideAnswer } from './reply';
import { el } from './dom';

/*
 * Review catalogue: the whole inventory, each item playable and markable KEEP/CUT, exported as
 * JSON so the owner can hand back a delete list. Items go through the production doors
 * (claimFace, playChoreo, claimOverlays, showScene) at PRIORITY.ai — what shows here is what
 * the model would get, not a harness-only rendering.
 */

type Group =
  | 'emotion' | 'variant' | 'act' | 'overlay' | 'widget' | 'app' | 'game' | 'screen'
  | 'activity' | 'sound' | 'theme' | 'head';

interface Item {
  group: Group;
  /** stable key for the marks file: `group:id` */
  key: string;
  label: string;
  /** small right-hand hint: model vocabulary, family, rendition count */
  hint: string;
  play: () => boolean;
}

type Mark = 'keep' | 'cut';

const MARKS_KEY = 'tomi_review_v1';
const UNLOCK_KEY = 'tomi_review_unlock_v1';
const HOLD_MS = 8000;

const GROUPS: [Group, string][] = [
  ['emotion', 'EMO'], ['variant', 'VAR'], ['act', 'ACTS'], ['overlay', 'OVL'],
  ['widget', 'WIDGET'], ['app', 'APP'], ['game', 'GAME'], ['screen', 'SCREEN'],
  ['activity', 'SELF'], ['sound', 'SOUND'], ['theme', 'THEME'], ['head', 'HEAD'],
];

const inPrompt = new Set(PROMPT_EMOTIONS);

/** Put the stage back to a bare face before the next item, so two items never overlap. */
function resetStage(next: Group): void {
  stopChoreo();
  releaseOverlays(PRIORITY.ai);
  stopActivity();
  const sceneGroup = next === 'widget' || next === 'app' || next === 'game' || next === 'screen'
    || next === 'activity';
  if (!sceneGroup && app.scene !== 'face') showScene('face');
  // a reply on screen owns the content zone, so a scene opened under it would stay invisible
  if (sceneGroup) hideAnswer();
}

function playEmotion(name: string, variant?: number): boolean {
  if (variant !== undefined) pinVariant(name, variant);
  const ok = claimFace(name, { priority: PRIORITY.ai, holdMs: HOLD_MS });
  if (!ok) clearVariantPin();
  return ok;
}

function buildItems(): Item[] {
  const items: Item[] = [];
  const push = (group: Group, id: string, hint: string, play: () => boolean, label = id) =>
    items.push({ group, key: `${group}:${id}`, label: label.toUpperCase(), hint, play });

  for (const n of EMOTION_NAMES) {
    const v = variantCount(n);
    push('emotion', n, `${inPrompt.has(n) ? 'AI' : 'LOCAL'}${v > 1 ? ` ·${v}` : ''}`,
      () => playEmotion(n, 0));
  }
  for (const n of EMOTION_NAMES) {
    const count = variantCount(n);
    if (count < 2) continue;
    for (let i = 0; i < count; i++) {
      push('variant', `${n}#${i}`, i ? `ALT ${i}` : 'BASE', () => playEmotion(n, i));
    }
  }
  for (const id of CHOREO_IDS) push('act', id, 'ACT', () => playChoreo(id, { priority: PRIORITY.ai }));
  for (const id of OVERLAY_IDS) {
    push('overlay', id, overlayFamily(id).toUpperCase(),
      () => claimOverlays([id], { priority: PRIORITY.ai, holdMs: HOLD_MS }));
  }
  for (const g of ['widget', 'app', 'game', 'screen'] as const) {
    for (const id of sceneIds(g)) push(g, id, g.toUpperCase(), () => showScene(id));
  }
  for (const id of ACTIVITY_IDS) push('activity', id, 'SELF', () => startActivity(id));
  for (const n of SOUND_NAMES) {
    push('sound', n, 'SFX', () => {
      playSnd(n);
      return S.soundsOn;
    });
  }
  for (const k of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
    push('theme', k, 'THEME', () => {
      setTheme(k);
      return true;
    });
  }
  for (const k of HEAD_KEYS) {
    push('head', k, k === 'none' ? 'OFF' : 'SHELL', () => {
      S.head = k;
      save();
      return true;
    });
  }
  return items;
}

// ---- marks ----
function loadMarks(): Record<string, Mark> {
  try {
    const raw = JSON.parse(localStorage.getItem(MARKS_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, Mark> = {};
    for (const [k, v] of Object.entries(raw)) if (v === 'keep' || v === 'cut') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function saveMarks(m: Record<string, Mark>): void {
  try {
    localStorage.setItem(MARKS_KEY, JSON.stringify(m));
  } catch {
    /* private mode — marks live for this tab only */
  }
}

// ---- unlock: every switch that hides part of the inventory, with a way back ----
const UNLOCK_FIELDS = [
  'overlays', 'ovlWorn', 'ovlWeather', 'ovlProps', 'ovlActs', 'soundsOn',
  'idleEmotes', 'selfActivity', 'showBrows', 'showMouth', 'showBlush',
] as const;
type UnlockField = (typeof UNLOCK_FIELDS)[number];

function unlocked(): boolean {
  return localStorage.getItem(UNLOCK_KEY) !== null;
}

function setUnlocked(on: boolean): void {
  if (on === unlocked()) return;
  if (on) {
    const before: Partial<Record<UnlockField, boolean>> = {};
    for (const f of UNLOCK_FIELDS) {
      before[f] = S[f];
      S[f] = true;
    }
    localStorage.setItem(UNLOCK_KEY, JSON.stringify(before));
  } else {
    try {
      const before = JSON.parse(localStorage.getItem(UNLOCK_KEY) ?? '{}') as Partial<Record<UnlockField, boolean>>;
      for (const f of UNLOCK_FIELDS) if (typeof before[f] === 'boolean') S[f] = before[f];
    } catch {
      /* a corrupt snapshot leaves everything on, which is the safe way to fail here */
    }
    localStorage.removeItem(UNLOCK_KEY);
  }
  save();
  refreshOverlayGate();
}

function exportReport(items: Item[], marks: Record<string, Mark>): string {
  const byGroup: Record<string, { cut: string[]; keep: string[]; unreviewed: number; total: number }> = {};
  for (const it of items) {
    const g = (byGroup[it.group] ??= { cut: [], keep: [], unreviewed: 0, total: 0 });
    g.total++;
    const m = marks[it.key];
    const id = it.key.slice(it.group.length + 1);
    if (m === 'cut') g.cut.push(id);
    else if (m === 'keep') g.keep.push(id);
    else g.unreviewed++;
  }
  return JSON.stringify({ kind: 'tomi-review', generated: new Date().toISOString(), groups: byGroup }, null, 2);
}

/**
 * Builds the CATALOG tab into `pane`. `filter` is the console's shared search box;
 * `isActive` tells the keyboard handler whether this tab is the one on screen.
 */
export function buildCatalog(pane: HTMLElement, filter: HTMLInputElement, isActive: () => boolean): () => void {
  const items = buildItems();
  const marks = loadMarks();
  let group: Group = 'emotion';
  let onlyOpen = false;
  let cur = -1;
  let autoTimer: ReturnType<typeof setInterval> | null = null;

  const groupBar = el('div', 'dcat-groups', pane);
  const groupBtns = GROUPS.map(([g, label]) => {
    const b = el('button', g === group ? 'sel' : '', groupBar, label);
    b.onclick = () => {
      group = g;
      cur = -1;
      groupBtns.forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
      render();
    };
    return b;
  });

  const opts = el('div', 'dcat-opts', pane);
  const unlockOpt = el('div', 'dopt', opts);
  const openOpt = el('div', 'dopt', opts);
  const syncOpts = () => {
    unlockOpt.textContent = `[${unlocked() ? 'x' : ' '}] UNLOCK_ALL`;
    openOpt.textContent = `[${onlyOpen ? 'x' : ' '}] ONLY_UNREVIEWED`;
  };
  unlockOpt.title = 'Switch on every overlay family, acts, sounds and face features; off restores your settings';
  unlockOpt.onclick = () => {
    setUnlocked(!unlocked());
    syncOpts();
  };
  openOpt.onclick = () => {
    onlyOpen = !onlyOpen;
    syncOpts();
    render();
  };
  syncOpts();

  const nav = el('div', 'dbtns', pane);
  el('button', '', nav, '◀').onclick = () => step(-1);
  el('button', '', nav, '▶').onclick = () => step(1);
  el('button', '', nav, 'KEEP').onclick = () => mark('keep');
  el('button', 'dcat-cut', nav, 'CUT').onclick = () => mark('cut');
  const autoBtn = el('button', '', nav, 'AUTO');
  autoBtn.onclick = () => toggleAuto();

  const progress = el('div', 'cnote dcat-progress', pane);
  const note = el('div', 'cnote dcat-progress', pane);
  note.textContent = '← → step · K keep · X cut · space replay';
  const list = el('div', 'dlist dcat-list', pane);

  const tools = el('div', 'dbtns', pane);
  el('button', '', tools, 'EXPORT').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([exportReport(items, marks)], { type: 'application/json' }));
    a.download = `tomi-review-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  el('button', '', tools, 'COPY').onclick = () => {
    void navigator.clipboard.writeText(exportReport(items, marks));
    setStatus('Review copied', 2000);
  };
  el('button', '', tools, 'RESET').onclick = () => {
    for (const it of visible()) delete marks[it.key];
    saveMarks(marks);
    render();
  };

  function visible(): Item[] {
    const f = filter.value.toLowerCase();
    return items.filter((it) => it.group === group
      && (!f || it.label.toLowerCase().includes(f))
      && (!onlyOpen || !marks[it.key] || it === items[cur]));
  }

  function play(idx: number): void {
    const it = items[idx];
    if (!it) return;
    cur = idx;
    resetStage(it.group);
    const ok = it.play();
    if (!ok) {
      setStatus(it.group === 'overlay' || it.group === 'sound'
        ? `${it.label}: switched off — turn on UNLOCK_ALL`
        : `${it.label}: refused (something louder holds the face)`, 3000);
    }
    render();
  }

  function step(dir: number): void {
    const vis = visible();
    if (!vis.length) return;
    const at = vis.indexOf(items[cur]);
    const next = vis[at < 0 ? 0 : (at + dir + vis.length) % vis.length];
    play(items.indexOf(next));
  }

  function mark(m: Mark): void {
    const it = items[cur];
    if (!it) return;
    if (marks[it.key] === m) delete marks[it.key];
    else marks[it.key] = m;
    saveMarks(marks);
    step(1);
  }

  function toggleAuto(): void {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    } else {
      autoTimer = setInterval(() => (isActive() ? step(1) : toggleAuto()), 2500);
      step(1);
    }
    autoBtn.classList.toggle('sel', Boolean(autoTimer));
  }

  function render(): void {
    const inGroup = items.filter((it) => it.group === group);
    const cut = inGroup.filter((it) => marks[it.key] === 'cut').length;
    const done = inGroup.filter((it) => marks[it.key]).length;
    progress.textContent = `${done}/${inGroup.length} reviewed · ${cut} cut`
      + (items[cur]?.group === group ? ` · now ${items[cur].label}` : '');

    list.innerHTML = '';
    for (const it of visible()) {
      const idx = items.indexOf(it);
      const m = marks[it.key];
      const b = el('button', `${idx === cur ? 'sel' : ''} ${m ? `m-${m}` : ''}`, list);
      el('span', '', b, it.label);
      el('span', 'tag', b, m ? m.toUpperCase() : it.hint);
      b.onclick = () => play(idx);
    }
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }

  addEventListener('keydown', (e) => {
    if (!isActive()) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'k' || e.key === 'K') mark('keep');
    else if (e.key === 'x' || e.key === 'X') mark('cut');
    else if (e.key === ' ' && cur >= 0) play(cur);
    else return;
    e.preventDefault();
  });

  render();
  return render;
}
