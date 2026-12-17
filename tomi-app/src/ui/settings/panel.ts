import { gsap } from 'gsap';
import { view } from '@/core/canvas';
import { app } from '@/app/state';
import { refreshAccount } from '@/ai/client';
import { onSettingsApplied } from '@/ai/settings-apply';
import { t, type TKey } from '@/i18n';
import { dom, el } from '../dom';
import { fold, helpButton, refreshControls, setHelp } from '../controls';
import { onProfileChange } from '../onboarding';
import { reduceMotion } from '../a11y';
import { setIcon, glyph, type GlyphName } from '../icons';
import { watchCase } from '../soft-case';
import { buildSystem } from './tab-system';
import { buildDisplay, buildColors } from './tab-visual';
import { buildText } from './tab-text';
import { buildFace } from './tab-face';
import { buildAI, buildVoice } from './tab-ai';
import { buildProfile, buildAccount, showProfile } from './tab-account';
import { buildMemory, showMemory } from './tab-memory';
import { buildAbilities } from './tab-abilities';
import { buildReading, showReading } from './tab-reading';

/**
 * Settings shell: the sliding panel, the tab bar and nothing else.
 * Each tab's contents live in their own module; a tab is one line here.
 */

let open = false;
let full = false;
let fullBtn: HTMLElement;
let tabsEl: HTMLElement | null = null;

/**
 * Sheet timing: the entrance lands on a small spring (the `--spring` curve in base.css has
 * the same ~10% overshoot), the exit is shorter and accelerates away. The face's free area
 * follows on a plain deceleration — a layout that overshoots makes the whole face wobble.
 */
const IN = { duration: 0.55, ease: 'back.out(1.5)' };
/** a bottom sheet that overshoots lifts off the frame's bottom edge, so it springs less */
const inEase = (): string => (side ? IN.ease : 'back.out(1.1)');
const AREA = { duration: 0.38, ease: 'power3.out' };
const OUT = { duration: 0.24, ease: 'power2.in' };
const dur = (d: number): number => (reduceMotion() ? 0 : d);

function setFullIcon(): void {
  setIcon(fullBtn, full ? 'collapse' : 'expand');
  const label = t(full ? 'ttCollapse' : 'ttExpand');
  fullBtn.title = label;
  fullBtn.setAttribute('aria-label', label);
}

/** Slide the soft pill under the selected tab; `instant` places it without a transition. */
function placeIndicator(instant = false): void {
  const bar = tabsEl;
  const ind = bar?.querySelector<HTMLElement>('.ind');
  const on = bar?.querySelector<HTMLElement>('button.on');
  if (!bar || !ind || !on) return;
  if (instant) bar.classList.remove('ready');
  ind.style.width = `${on.offsetWidth}px`;
  ind.style.height = `${on.offsetHeight}px`;
  ind.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
  if (instant) requestAnimationFrame(() => bar.classList.add('ready'));
}
/** true while the panel is docked to the right edge rather than the bottom */
let side = false;

/**
 * Which edge the panel comes from. Orientation, not device class: a phone held sideways
 * has the same problem a desktop does — a bottom sheet leaves a letterbox strip for the
 * face and wastes the width it does have.
 */
const wantsSide = (): boolean => window.innerWidth > window.innerHeight;

/** What the stylesheet asks for along the docked axis, with any inline override out of the way. */
function naturalSize(): number {
  const prop = side ? 'width' : 'height';
  const prev = dom.cfg.style[prop];
  dom.cfg.style[prop] = '';
  const r = dom.cfg.getBoundingClientRect();
  dom.cfg.style[prop] = prev;
  return side ? r.width : r.height;
}

/** The sheet floats inside the frame: its distance from the docked edge, from the stylesheet. */
const edgeGap = (): number => parseFloat(getComputedStyle(dom.cfg)[side ? 'right' : 'bottom']) || 0;

/** Fraction of the docked axis the app keeps once the panel is in place. */
function freeShare(): number {
  const span = side ? window.innerWidth : window.innerHeight;
  return Math.max(0.2, 1 - (naturalSize() + edgeGap()) / span);
}
const freeArea = (): { f: number; fx: number } => (side ? { f: 1, fx: freeShare() } : { f: freeShare(), fx: 1 });

/**
 * How far the right-hand corner keys slide left so they ride along the side sheet's edge
 * instead of hiding under it. Applied as `--kx` on the root, read by the `translate` property
 * in dock.css, so a key's own press transform and this offset never fight; offsetLeft ignores both.
 */
function keyShift(): number {
  if (!side) return 0;
  const k = dom.btnCfg;
  const sheetLeft = window.innerWidth - edgeGap() - naturalSize();
  return Math.min(0, sheetLeft - 12 - (k.offsetLeft + k.offsetWidth));
}

/** Expanded, the sheet fills the frame but keeps its margin from every edge. */
const fullSize = (): number => (side ? window.innerWidth : window.innerHeight) - 2 * edgeGap();

/** Re-read the orientation and lay the panel out for it. */
function applyDock(): void {
  side = wantsSide();
  dom.cfg.classList.toggle('side', side);
  // the previous dock sized the other axis inline, and that would beat the stylesheet
  gsap.set(dom.cfg, { clearProps: 'width,height' });
  if (full) gsap.set(dom.cfg, side ? { width: fullSize() } : { height: fullSize() });
  placeIndicator(true);
}

/** Park the panel off its own edge — past its margin and its shadow, so nothing peeks in. */
function park(): void {
  const off = edgeGap() + 80;
  gsap.set(dom.cfg, side
    ? { x: off, y: 0, xPercent: 100, yPercent: 0 }
    : { x: 0, y: off, xPercent: 0, yPercent: 100 });
}

/** Bring the selected tab into view inside the strip without scrolling anything else. */
function centreTab(smooth: boolean): void {
  const bar = tabsEl;
  const b = bar?.querySelector<HTMLElement>('button.on');
  if (!bar || !b) return;
  bar.scrollTo({
    left: side ? 0 : b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2,
    top: side ? b.offsetTop - (bar.clientHeight - b.offsetHeight) / 2 : 0,
    behavior: smooth && !reduceMotion() ? 'smooth' : 'auto',
  });
}

export function openCfg(): void {
  if (open) return;
  open = true;
  void refreshAccount(); // the balance may have moved on another device
  applyDock();
  park(); // the screen may have turned since the last close
  gsap.set(dom.cfg, { visibility: 'visible' });
  gsap.to(dom.cfg, { x: 0, y: 0, xPercent: 0, yPercent: 0, ...IN, ease: inEase(), duration: dur(IN.duration) });
  // shrink the app's usable area so the face isn't hidden behind the panel
  gsap.to(view, { ...freeArea(), ...AREA, duration: dur(AREA.duration) });
  gsap.to(document.documentElement, { '--kx': `${keyShift()}px`, ...IN, duration: dur(IN.duration) });
  dom.btnCfg.classList.add('on');
  dom.btnCfg.setAttribute('aria-expanded', 'true');
  // the contents settle a beat after the sheet itself
  gsap.fromTo(['#cfgTabs', '#cfgBody'], { autoAlpha: 0, y: 8 }, {
    autoAlpha: 1, y: 0, duration: dur(0.26), delay: dur(0.08), ease: 'power2.out', stagger: dur(0.04),
  });
  placeIndicator(true);
  centreTab(false);
  fade(dom.dock, false);
  fade(dom.status, false);
}

export function closeCfg(): void {
  if (!open) return;
  open = false;
  if (full) {
    full = false;
    setFullIcon();
    gsap.set(dom.cfg, { clearProps: side ? 'width' : 'height' });
  }
  const off = edgeGap() + 80;
  gsap.to(dom.cfg, {
    ...(side ? { xPercent: 100, x: off } : { yPercent: 100, y: off }),
    ...OUT,
    duration: dur(OUT.duration),
    // hidden once parked, so a closed sheet is out of the tab order
    onComplete: () => {
      if (!open) gsap.set(dom.cfg, { visibility: 'hidden' });
    },
  });
  gsap.to(document.documentElement, { '--kx': '0px', ...OUT, duration: dur(OUT.duration) });
  dom.btnCfg.classList.remove('on');
  dom.btnCfg.setAttribute('aria-expanded', 'false');
  gsap.to(view, { f: 1, fx: 1, ...OUT, duration: dur(OUT.duration) });
  if (!app.voiceMode) {
    fade(dom.dock, true);
    fade(dom.status, true);
  }
}

/**
 * A bottom sheet follows a finger pulled down from its handle or title row, and closes past
 * a third of its height or on a quick flick. Only the grab zone takes the gesture: the body
 * and the tab strip keep their native scroll, which a drag layered on top would fight.
 */
function bindDrag(): void {
  const zone = [dom.cfg.querySelector<HTMLElement>('.handle')!, document.getElementById('cfgHead')!];
  let id = -1;
  let y0 = 0;
  let last = { y: 0, t: 0 };
  let speed = 0;
  let dy = 0;

  const down = (e: PointerEvent): void => {
    if (side || !open || id !== -1 || !e.isPrimary || (e.target as Element).closest('button')) return;
    id = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(id);
    gsap.killTweensOf(dom.cfg, 'y');
    y0 = e.clientY - (Number(gsap.getProperty(dom.cfg, 'y')) || 0);
    last = { y: e.clientY, t: e.timeStamp };
    speed = 0;
    dy = 0;
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    const raw = e.clientY - y0;
    // pulled up, the sheet only gives a little: there is no taller state to drag it into
    dy = raw < 0 ? raw * 0.15 : raw;
    gsap.set(dom.cfg, { y: dy });
    const dt = e.timeStamp - last.t;
    if (dt > 0) speed = (e.clientY - last.y) / dt;
    last = { y: e.clientY, t: e.timeStamp };
  };
  const up = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    id = -1;
    const h = dom.cfg.getBoundingClientRect().height;
    // a speed reading older than a few frames is a finger that stopped before letting go
    const flick = e.timeStamp - last.t < 80 && speed > 0.6;
    if (e.type === 'pointerup' && dy > 8 && (flick || dy > h / 3)) closeCfg();
    else gsap.to(dom.cfg, { y: 0, duration: dur(0.45), ease: 'back.out(1.1)' });
  };
  for (const z of zone) {
    z.addEventListener('pointerdown', down);
    z.addEventListener('pointermove', move);
    z.addEventListener('pointerup', up);
    z.addEventListener('pointercancel', up);
  }
}

function fade(e: HTMLElement, show: boolean): void {
  gsap.to(e, {
    autoAlpha: show ? 1 : 0,
    y: show ? 0 : 10,
    duration: dur(show ? 0.3 : 0.2),
    ease: show ? 'power2.out' : 'power2.in',
  });
}

interface TabDef {
  id: GlyphName;
  label: TKey;
  /** what the tab is for, behind the "?" in the title row; none = no "?" */
  hints: TKey[];
  build: (p: HTMLElement) => void;
  /** runs when the tab is opened — for panes whose contents come from the network */
  show?: () => void;
}

const TABS: TabDef[] = [
  { id: 'sys', label: 'tabSys', hints: ['hintSys', 'tapHint'], build: buildSystem },
  { id: 'dsp', label: 'tabDsp', hints: ['hintDsp'], build: buildDisplay },
  { id: 'col', label: 'tabCol', hints: ['hintCol'], build: buildColors },
  { id: 'txt', label: 'tabTxt', hints: ['hintTxt'], build: buildText },
  { id: 'face', label: 'tabFace', hints: [], build: buildFace },
  { id: 'ai', label: 'tabAi', hints: ['hintAi'], build: buildAI },
  { id: 'voice', label: 'tabVoice', hints: ['hintVoice'], build: buildVoice },
  { id: 'prof', label: 'tabProf', hints: ['hintProf'], build: buildProfile, show: showProfile },
  { id: 'acc', label: 'tabAcc', hints: ['hintAcc', 'memWhere'], build: buildAccount },
  { id: 'mem', label: 'tabMem', hints: ['hintMem'], build: buildMemory, show: showMemory },
  { id: 'read', label: 'tabRead', hints: ['hintRead', 'rdNote'], build: buildReading, show: showReading },
  { id: 'can', label: 'tabCan', hints: ['hintCan', 'abNote'], build: buildAbilities },
];

export function buildSettings(): void {
  // GSAP parses the translate from the CSS as a pixel offset; set the parked pose through
  // GSAP before animating, otherwise the first open jumps from the wrong place (this was
  // the panel bug in the prototype)
  applyDock();
  park();

  // turning the screen re-docks the panel; while it is open the app's free area moves with it
  addEventListener('resize', () => {
    if (wantsSide() === side) {
      // the size is clamped against the viewport, so the bite the panel takes moved too
      if (open && full) gsap.set(dom.cfg, side ? { width: fullSize() } : { height: fullSize() });
      if (open) gsap.set(view, freeArea());
      if (open && !full) gsap.set(document.documentElement, { '--kx': `${keyShift()}px` });
      return;
    }
    applyDock();
    if (!open) return park();
    gsap.set(dom.cfg, { x: 0, y: 0, xPercent: 0, yPercent: 0 });
    gsap.set(view, freeArea());
    gsap.set(document.documentElement, { '--kx': `${full ? 0 : keyShift()}px` });
  });

  dom.btnCfg.onclick = () => (open ? closeCfg() : openCfg());
  const closeBtn = document.getElementById('cfgClose')!;
  setIcon(closeBtn, 'close');
  closeBtn.title = t('ttClose');
  closeBtn.setAttribute('aria-label', t('ttClose'));
  closeBtn.onclick = closeCfg;
  dom.cfg.addEventListener('tomi:close', closeCfg);
  bindDrag();
  document.getElementById('cfgTitleText')!.textContent = t('ttSettings');

  fullBtn = document.getElementById('cfgFull')!;
  setFullIcon();
  fullBtn.onclick = () => {
    full = !full;
    setFullIcon();
    // The panel grows along whichever axis it is docked on — a one-off resize on a click.
    // An inline size left behind would beat the clamp on the next viewport change.
    const prop = side ? 'width' : 'height';
    gsap.to(dom.cfg, {
      [prop]: full ? fullSize() : naturalSize(),
      duration: dur(0.32),
      ease: 'power3.out',
      onComplete: full ? undefined : () => gsap.set(dom.cfg, { clearProps: prop }),
    });
  };

  const bar = document.getElementById('cfgTabs')!;
  tabsEl = bar;
  const bodyEl = document.getElementById('cfgBody')!;
  let current = 0;

  // one "?" in the title row speaks for whichever tab is open
  const qm = helpButton('');
  document.getElementById('cfgTitle')!.after(qm);
  const intros: (HTMLElement | null)[] = [];
  const showIntro = (on: boolean): void => {
    const box = intros[current];
    qm.hidden = !box;
    if (box) setHelp(qm, box, on);
  };
  qm.onclick = () => {
    const on = !intros[current]?.classList.contains('open');
    if (on) bodyEl.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
    showIntro(on);
  };

  TABS.forEach((tab, i) => {
    const b = el('button', i ? '' : 'on', bar);
    b.type = 'button';
    b.append(glyph(tab.id), t(tab.label));
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(!i));
    const pane = el('div', `cpane${i ? '' : ' on'}`, bodyEl);
    pane.setAttribute('role', 'tabpanel');
    intros.push(tab.hints.length ? fold(pane, tab.hints.map((k) => t(k))) : null);
    tab.build(pane);
    b.onclick = () => {
      if (i === current) return;
      // the new pane drifts in from the side its tab lies on
      const d = Math.sign(i - current) * 14;
      showIntro(false);
      current = i;
      showIntro(false);
      bar.querySelectorAll('button').forEach((x) => {
        x.classList.remove('on');
        x.setAttribute('aria-selected', 'false');
      });
      b.classList.add('on');
      b.setAttribute('aria-selected', 'true');
      bodyEl.querySelectorAll('.cpane').forEach((p) => p.classList.remove('on', 'enter'));
      pane.style.setProperty('--dx', side ? '0px' : `${d}px`);
      pane.style.setProperty('--dy', side ? `${d / 2}px` : '0px');
      pane.classList.add('on');
      void pane.offsetWidth; // restart the entrance animation
      pane.classList.add('enter');
      bodyEl.scrollTop = 0;
      placeIndicator();
      tab.show?.();
      // the bar alone is scrolled: scrollIntoView would move every scrollable ancestor too
      centreTab(true);
    };
  });

  showIntro(false);

  // labels change width when the web font lands
  new ResizeObserver(() => placeIndicator(true)).observe(bar);
  void document.fonts.ready.then(() => placeIndicator(true));

  onSettingsApplied(refreshControls);
  onProfileChange(refreshControls);
  refreshControls();
  watchCase(dom.cfg, true);
}
