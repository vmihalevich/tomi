import { S, save } from '@/settings/store';
import { app } from '@/app/state';
import { PROVIDERS, PROVIDER_KEYS } from '@/config/providers';
import { EMOTION_NAMES, variantCount } from '@/face/emotions';
import { getEmotion, getVariant } from '@/face/state';
import { SPEECH_MOODS, SPEECH_SPEEDS, clampSpeechMs, isSpeechMood, isSpeechSpeed }
  from '@/face/speech-shape';
import { speakMouth, stopMouth, speechLeft, speechOwner, moodFromAffect }
  from '@/behaviour/speech-channel';
import { partCount } from '@/face/particles';
import { onEmotion } from '@/core/loop';
import { claimFace } from '@/behaviour';
import { PRIORITY } from '@/behaviour/priority';
import { gridInfo } from '@/core/grid';
import { view, DPR } from '@/core/canvas';
import { listening } from '@/audio/stt';
import { ttsEngine } from '@/audio/tts';
import { directAllowed } from '@/ai/direct';
import { creditsLabel, activeModel, lastUsage } from '@/ai/client';
import { battery } from '@/platform/battery';
import { showScene, sceneIds } from '@/scenes';
import { showAnswer } from './reply';
import { PHRASES } from './demo-text';
import { chatHistory, lastRaw } from './chat';
import { clearHistory } from './commands';
import { closeCfg } from './settings/panel';
import { refreshControls } from './controls';
import { setStatus } from './status';
import { dom, el, need } from './dom';
import { buildCatalog } from './debug-catalog';

const START = performance.now();

// Through the arbiter, not selectEmotion: a direct write was overridden by idle drift within
// seconds, so the button looked broken.
const showEmotion = (n: string): boolean => claimFace(n, { priority: PRIORITY.ai, holdMs: 8000 });

// ---- window chrome: drag, resize, collapse; geometry persists ----
const POS_KEY = 'tomi_dbg_pos';
const H_KEY = 'tomi_dbg_h';

let collapsed = false;
let pos = { x: 20, y: 80 };
let height = 430;

try {
  const p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as typeof pos | null;
  if (p) pos = p;
  const h = parseInt(localStorage.getItem(H_KEY) ?? '', 10);
  if (h) height = Math.max(150, Math.min(640, h));
} catch {
  /* ignore a corrupt geometry blob */
}

function apply(): void {
  const dbg = dom.dbg;
  dbg.style.left = `${pos.x}px`;
  dbg.style.top = `${pos.y}px`;
  dbg.style.height = collapsed ? 'auto' : `${height}px`;
  need('dbgMain').style.display = collapsed ? 'none' : 'flex';
}

function clamp(): void {
  pos.x = Math.max(0, Math.min(pos.x, window.innerWidth - dom.dbg.offsetWidth));
  pos.y = Math.max(0, Math.min(pos.y, window.innerHeight - 120));
  apply();
}

// ---- system stats ----
const perms: Record<string, string> = {
  microphone: '…',
  camera: '…',
  notifications: '…',
  vibration: 'vibrate' in navigator ? 'SUPPORTED' : 'UNSUPPORTED',
};

function queryPerms(): void {
  for (const name of ['microphone', 'camera', 'notifications']) {
    navigator.permissions
      ?.query({ name: name as PermissionName })
      .then((st) => {
        perms[name] = st.state.toUpperCase();
        st.onchange = () => (perms[name] = st.state.toUpperCase());
      })
      .catch(() => (perms[name] = 'UNKNOWN'));
  }
}

/** which engine would speak the next reply, and in which voice */
function ttsVoiceLabel(): string {
  const engine = ttsEngine();
  if (!engine) return 'UNSUPPORTED';
  if (!S.voiceOn) return 'OFF';
  const voice = engine === 'browser' ? S.voices.browser || 'DEFAULT' : S.voices[S.provider] ?? '';
  return `ON · ${engine.toUpperCase()} · ${voice}`;
}

const stateCls = (v: string): string => {
  const s = v.toLowerCase();
  if (s === 'granted' || s === 'supported') return 'st-ok';
  if (s === 'denied' || s === 'unsupported') return 'st-bad';
  return 'st-warn';
};

function fmtUptime(ms: number): string {
  const s = (ms / 1000) | 0;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p((s / 3600) | 0)}:${p(((s % 3600) / 60) | 0)}:${p(s % 60)}`;
}

/** dev builds name the rendition on screen, `WINK-v2`, the same key `/emotion` accepts */
function emotionLabel(): string {
  const n = getEmotion();
  return import.meta.env.DEV && variantCount(n) > 1 ? `${n}-v${getVariant()}` : n;
}

function sysRows(): [string, string][] {
  const mem = (performance as any).memory as
    | { jsHeapSizeLimit: number; usedJSHeapSize: number }
    | undefined;
  const g = gridInfo();
  const conn = (navigator as any).connection as { effectiveType?: string } | undefined;

  return [
    ['SYSTEM UPTIME', fmtUptime(performance.now() - START)],
    ['RESOLUTION', `${view.CW} x ${view.CH}`],
    ['FPS', `${app.fps}${S.fpsCap ? ` / CAP ${S.fpsCap}` : ''}`],
    ['FRAME', app.fps ? `${(1000 / app.fps).toFixed(1)} MS` : '—'],
    ['GRID', g.off ? 'OFF' : `${g.cols}×${g.rows} (${g.cols * g.rows} PX)`],
    ['SCENE', app.scene.toUpperCase()],
    ['EMOTION', emotionLabel()],
    ['PARTICLES', String(partCount())],
    ['SPEECH', app.speaking ? 'ACTIVE' : 'IDLE'],
    ['MIC', listening() ? 'LISTENING' : 'OFF'],
    ['REQUEST', app.busy ? 'PENDING' : 'IDLE'],
    ['AI ROUTE', S.useBackend ? 'BACKEND' : directAllowed() ? 'DIRECT (DEV)' : 'NONE'],
    ['THEME', S.theme],
    ['GLOW', S.glowMode.toUpperCase()],
    ['PIX COLOR', S.pixMode.toUpperCase()],
    ['PLATFORM', navigator.platform || '?'],
    ['CORES', `${navigator.hardwareConcurrency || '?'} LOGICAL`],
    ['PIXEL RATIO', `${DPR}x`],
    ['MEMORY LIMIT', mem ? `${Math.round(mem.jsHeapSizeLimit / 1048576)}MB` : 'N/A'],
    ['MEM USED', mem ? `${(mem.usedJSHeapSize / 1048576).toFixed(1)}MB` : 'N/A'],
    ['BATTERY', battery.level < 0 ? 'ERR' : `${(battery.level * 100) | 0}%${battery.charging ? ' [CHG]' : ''}`],
    ['NET', conn?.effectiveType ?? (navigator.onLine ? 'ONLINE' : 'OFFLINE')],
    ['SCREEN', `${screen.width}×${screen.height}`],
    ['LANG', navigator.language],
    ['STORAGE', `${(localStorage.getItem('tomi_settings_v1') ?? '').length} B`],
    ['UA', `${navigator.userAgent.slice(0, 52)}…`],
  ];
}

function report(): string {
  const p = PROVIDERS[S.provider];
  return [
    '--- TOMI DIAGNOSTIC REPORT ---',
    `TIMESTAMP: ${new Date().toISOString()}`,
    ...sysRows().map(([k, v]) => `${k}: ${v}`),
    '',
    '[PERMISSIONS / HARDWARE]',
    ...Object.entries(perms).map(([k, v]) => `${k.toUpperCase()}: ${v}`),
    '',
    '[AI CONFIG]',
    `PROVIDER: ${p.name}`,
    `MODEL: ${S.models[S.provider]}`,
    `TEMP: ${S.temp} | TOP_K: ${S.topK} | TOP_P: ${S.topP}`,
    `PERSONA: ${S.persona.toUpperCase()}`,
    `TTS: ${ttsEngine() ? (S.voiceOn ? `ON · ${ttsEngine()!.toUpperCase()}` : 'OFF') : 'UNSUPPORTED'}`,
    '------------------------------',
  ].join('\n');
}

// ---- scene catalogue ----
//
// Derived from the registry, not restated. The hand-kept version had already drifted: three
// widgets (moon, year, dice) and four screens (aquarium, matrix, lava, bounce) were missing,
// so seven of the twenty-four registered scenes were unreachable from this console — and it
// labelled `rain` as "MATRIX RAIN" while the real `matrix` scene was one of the absent ones.
// The abilities tab (ui/settings/tab-abilities.ts) already made this argument in a comment;
// it was right.
const APP_GROUPS: [string, string[]][] = [
  ['WIDGETS', sceneIds('widget')],
  ['APPS', sceneIds('app')],
  ['GAMES', sceneIds('game')],
];

/** the two virtual ids first, then every registered screen */
const SCENE_LIST: string[] = ['face', 'text', ...sceneIds('screen')];

export function buildDebug(): void {
  const dbg = dom.dbg;
  const tabsEl = need('dbgTabs');
  const bodyEl = need('dbgBody');
  const searchEl = need('dbgSearch');
  const filter = need<HTMLInputElement>('dbgFilter');

  dom.btnDbg.onclick = () => {
    dbg.classList.toggle('open');
    clamp();
  };
  need('dbgX').onclick = () => dbg.classList.remove('open');
  need('dbgMin').onclick = () => {
    collapsed = !collapsed;
    apply();
  };

  addEventListener('keydown', (e) => {
    if (e.altKey && e.code === 'KeyD') {
      e.preventDefault();
      dom.btnDbg.classList.add('rev');
      dbg.classList.toggle('open');
      clamp();
    }
    if (e.key === 'Escape') closeCfg();
  });

  // drag by the title, resize by the grip
  const head = need('dbgHead');
  let drag: { dx: number; dy: number } | null = null;
  head.querySelector('.tt')!.addEventListener('pointerdown', (e) => {
    const pe = e as PointerEvent;
    pe.preventDefault();
    drag = { dx: pe.clientX - pos.x, dy: pe.clientY - pos.y };
    head.setPointerCapture(pe.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!drag) return;
    pos = { x: e.clientX - drag.dx, y: e.clientY - drag.dy };
    clamp();
  });
  head.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    localStorage.setItem(POS_KEY, JSON.stringify(pos));
  });

  const grip = need('dbgResize');
  let rsz: { y: number; h: number } | null = null;
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    rsz = { y: e.clientY, h: height };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!rsz) return;
    const max = Math.min(640, window.innerHeight - pos.y - 16);
    height = Math.max(150, Math.min(max, rsz.h + (e.clientY - rsz.y)));
    apply();
  });
  grip.addEventListener('pointerup', () => {
    if (!rsz) return;
    rsz = null;
    localStorage.setItem(H_KEY, String(height));
  });

  addEventListener('resize', clamp);

  // ---- tabs ----
  const pane: Record<string, HTMLDivElement> = {};
  const TABS: [string, string][] = [
    ['system', 'SYSTEM'], ['ai', 'AI'], ['emotions', 'EMOTIONS'], ['apps', 'APPS'], ['scenes', 'SCENES'],
    ['catalog', 'CATALOG'],
  ];
  let activeTab = 'system';
  let renderCatalog = (): void => {};

  TABS.forEach(([id, label], i) => {
    const b = el('button', i ? '' : 'on', tabsEl, label);
    pane[id] = el('div', '', bodyEl);
    if (i) pane[id].style.display = 'none';
    b.onclick = () => {
      filter.value = '';
      tabsEl.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      Object.values(pane).forEach((p) => (p.style.display = 'none'));
      pane[id].style.display = '';
      activeTab = id;
      dbg.classList.toggle('wide', id === 'catalog');
      // the catalogue is a list you walk through; the default 430 px shows four rows of it
      if (id === 'catalog' && !collapsed && height < 600) {
        height = Math.max(height, Math.min(600, window.innerHeight - pos.y - 16));
      }
      clamp();
      (searchEl as HTMLElement & { hidden: boolean }).hidden = id === 'system' || id === 'ai';
      filter.placeholder = `FILTER_${label}...`;
      renderEmotions();
      renderScenes();
      renderCatalog();
    };
  });

  filter.oninput = () => {
    renderEmotions();
    renderScenes();
    renderCatalog();
  };

  // ---- SYSTEM tab ----
  let autoTimer: ReturnType<typeof setInterval> | null = null;
  let autoIdx = 0;

  const opts = [
    { label: 'SLOW_MOTION', get: () => app.slowMo, set: (v: boolean) => (app.slowMo = v) },
    { label: 'PAUSE_RENDER', get: () => app.paused, set: (v: boolean) => (app.paused = v) },
    { label: 'IDLE_BLINK', get: () => app.idleBlink, set: (v: boolean) => (app.idleBlink = v) },
    {
      label: 'AUTO_EMOTIONS',
      get: () => Boolean(autoTimer),
      set: (v: boolean) => {
        if (autoTimer) {
          clearInterval(autoTimer);
          autoTimer = null;
        }
        if (!v) return;
        autoTimer = setInterval(() => {
          autoIdx = (autoIdx + 1) % EMOTION_NAMES.length;
          showEmotion(EMOTION_NAMES[autoIdx]);
        }, 2300);
      },
    },
  ];

  const optEls = opts.map((o) => {
    const d = el('div', 'dopt', pane.system);
    d.onclick = () => {
      o.set(!o.get());
      optRefresh();
    };
    return d;
  });
  const optRefresh = () => {
    opts.forEach((o, i) => (optEls[i].textContent = `[${o.get() ? 'x' : ' '}] ${o.label}`));
  };
  optRefresh();

  const sysCard = el('div', 'dcard', pane.system);
  const sysStats = el('div', '', sysCard);
  el('div', 'dsec', sysCard, 'PERMISSIONS / HARDWARE');
  const permBox = el('div', '', sysCard);
  const btns = el('div', 'dbtns', sysCard);
  el('button', '', btns, 'COPY').onclick = () => {
    void navigator.clipboard.writeText(report());
    setStatus('Diagnostics copied', 2500);
  };
  el('button', '', btns, 'DOWNLOAD').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([report()], { type: 'text/plain' }));
    a.download = 'tomi_diag.txt';
    a.click();
  };

  // ---- AI tab ----
  // In backend mode the server picks the model. Leaving an editable "provider/model"
  // field that silently does nothing is worse than not having one.
  const routeNote = el('div', 'cnote', pane.ai);
  routeNote.style.cssText = 'font-size:10px;margin-bottom:8px;line-height:1.5';
  const syncRouteNote = () => {
    routeNote.textContent = S.useBackend
      ? 'BACKEND MODE — the server chooses provider, model and max tokens. The fields below apply only to DEV_DIRECT_KEYS.'
      : 'DIRECT MODE — provider, model and key below are used as-is from this browser.';
    routeNote.style.color = S.useBackend ? 'rgba(255,255,255,.4)' : '#eab308';
  };
  syncRouteNote();

  el('div', 'dsec', pane.ai, 'OVERRIDES SAVED TO TOMI_CONFIG');
  el('label', 'dlabel', pane.ai, 'PROVIDER');
  const provGrid = el('div', 'dgrid2', pane.ai);
  const provBtns = PROVIDER_KEYS.map((k) => {
    const b = el('button', k === S.provider ? 'sel' : '', provGrid, PROVIDERS[k].name.toUpperCase());
    b.onclick = () => {
      S.provider = k;
      save();
      provBtns.forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
      keyInp.value = S.keys[k] ?? '';
      modelInp.value = S.models[k];
      refreshControls(); // the voice picker in settings depends on the provider
    };
    return b;
  });

  el('label', 'dlabel', pane.ai, 'BACKEND URL');
  const bkInp = el('input', 'dinp', pane.ai);
  bkInp.placeholder = 'http://localhost:3580';
  bkInp.value = S.backendUrl;
  bkInp.oninput = () => {
    S.backendUrl = bkInp.value.trim() || 'http://localhost:3580';
    save();
  };

  // direct keys: opt-in, and the warning stays visible while it's on
  const dkWrap = el('div', '', pane.ai);
  const dkOpt = el('div', 'dopt', dkWrap);
  const dkNote = el('div', 'cnote', dkWrap);
  dkNote.style.cssText = 'color:#eab308;font-size:9px;margin:4px 0 8px';
  const dkRefresh = () => {
    dkOpt.textContent = `[${S.devDirectKeys ? 'x' : ' '}] DEV_DIRECT_KEYS`;
    dkNote.textContent = S.devDirectKeys
      ? directAllowed()
        ? '⚠ key lives in this browser and is sent straight to the provider. localhost only.'
        : '⚠ enabled but blocked: this origin is not localhost. Requests will fail.'
      : 'Off — the browser never holds a provider key; calls go through the backend.';
    keyWrap.style.display = S.devDirectKeys ? '' : 'none';
  };
  dkOpt.onclick = () => {
    S.devDirectKeys = !S.devDirectKeys;
    save();
    dkRefresh();
    syncRouteNote();
  };

  const keyWrap = el('div', '', pane.ai);
  el('label', 'dlabel', keyWrap, 'API KEY (DEV ONLY)');
  const keyInp = el('input', 'dinp', keyWrap);
  keyInp.type = 'password';
  keyInp.placeholder = 'sk-…';
  keyInp.value = S.keys[S.provider] ?? '';
  keyInp.oninput = () => {
    S.keys[S.provider] = keyInp.value.trim();
    save();
  };
  dkRefresh();

  el('label', 'dlabel', pane.ai, 'MODEL ID');
  const modelInp = el('input', 'dinp', pane.ai);
  modelInp.value = S.models[S.provider];
  modelInp.oninput = () => {
    S.models[S.provider] = modelInp.value.trim();
    save();
  };

  const g3 = el('div', 'dgrid3', pane.ai);
  const num = (parent: HTMLElement, label: string, get: () => number, set: (v: number) => void, step: string) => {
    const w = el('div', '', parent);
    el('label', 'dlabel', w, label);
    const i = el('input', 'dinp', w);
    i.type = 'number';
    i.step = step;
    i.value = String(get());
    i.oninput = () => {
      const v = parseFloat(i.value);
      if (!Number.isNaN(v)) {
        set(v);
        save();
      }
    };
  };
  num(g3, 'TEMP', () => S.temp, (v) => (S.temp = v), '0.1');
  num(g3, 'TOP K', () => S.topK, (v) => (S.topK = Math.round(v)), '1');
  num(g3, 'TOP P', () => S.topP, (v) => (S.topP = v), '0.05');

  el('label', 'dlabel', pane.ai, 'SYSTEM INSTRUCTION');
  const sysInp = el('textarea', 'dinp', pane.ai);
  sysInp.placeholder = '(empty — default Tomi instruction with personality & profile)';
  sysInp.value = S.sysOverride;
  sysInp.oninput = () => {
    S.sysOverride = sysInp.value;
    save();
  };

  const aiKV = el('div', 'dcard', pane.ai);
  el('label', 'dlabel', pane.ai, 'SIMULATE CUSTOM REPLY');
  const sim = el('input', 'dinp', pane.ai);
  sim.placeholder = 'type any text and press Enter…';
  sim.onkeydown = (e) => {
    if (e.key === 'Enter' && sim.value.trim()) {
      e.preventDefault();
      showAnswer(sim.value.trim(), getEmotion());
    }
  };

  const aiBtns = el('div', 'dbtns', pane.ai);
  el('button', '', aiBtns, 'SIMULATE_TEXT').onclick = () => {
    if (sim.value.trim()) showAnswer(sim.value.trim(), getEmotion());
  };
  el('button', '', aiBtns, 'SIMULATE_REPLY').onclick = () => {
    const ph = PHRASES[(Math.random() * PHRASES.length) | 0];
    showAnswer(ph.t, ph.e);
  };
  el('button', '', aiBtns, 'CLEAR_HISTORY').onclick = () => {
    clearHistory.fn();
    setStatus('History cleared', 2000);
  };

  const rawPre = document.createElement('pre');
  rawPre.style.cssText =
    'font-size:9px;color:#15803d;white-space:pre-wrap;word-break:break-all;max-height:80px;' +
    'overflow:auto;border:1px solid rgba(34,197,94,.2);padding:6px;margin-top:8px';
  pane.ai.appendChild(rawPre);

  // ---- EMOTIONS tab ----
  const emoGrid = el('div', 'dgrid2', pane.emotions);
  function renderEmotions(): void {
    emoGrid.innerHTML = '';
    const f = filter.value.toLowerCase();
    for (const n of EMOTION_NAMES.filter((x) => x.toLowerCase().includes(f))) {
      const b = el('button', n === getEmotion() ? 'sel' : '', emoGrid, n);
      b.onclick = () => showEmotion(n);
    }
  }
  onEmotion(renderEmotions);

  // ---- the speaking mouth, in the EMOTIONS tab because a mood is judged against a face ----
  /*
   * `speak <ms> <speed> <mood>` — the spelling the plan asked for, in the only place this app
   * has for a typed command. Every argument is optional and every one is validated rather
   * than trusted: `speak 4500`, `speak 250 vfast laughing`, or just `speak` for four seconds
   * of the mood the current affect implies.
   *
   * The two caricatures are reachable here and only here (and in `?speech`): nothing
   * automatic will ever pick them, which is the point of having them.
   */
  el('div', 'dsec', pane.emotions, '> SPEAKING MOUTH');
  const spkNote = el('div', 'cnote', pane.emotions);
  spkNote.style.cssText = 'font-size:9px;margin:2px 0 6px;opacity:.75';
  spkNote.textContent = `speak <10…999999> <${SPEECH_SPEEDS.join('|')}> <${SPEECH_MOODS.join('|')}>`;
  const spkInp = el('input', 'dinp', pane.emotions);
  spkInp.placeholder = 'speak 4500 fast happy';
  const spkOut = el('div', 'cnote', pane.emotions);
  spkOut.style.cssText = 'font-size:9px;margin:4px 0 8px';

  function runSpeak(line: string): void {
    const parts = line.trim().split(/\s+/).filter(Boolean);
    if (parts[0] === 'speak') parts.shift();
    const ms = clampSpeechMs(parts.length ? Number(parts[0]) : 4000);
    const auto = moodFromAffect();
    let speed = auto.speed;
    let mood = auto.mood;
    for (const a of parts.slice(1)) {
      const t = a.toLowerCase();
      if (isSpeechSpeed(t)) speed = t;
      else if (isSpeechMood(t)) mood = t;
      else {
        spkOut.style.color = '#eab308';
        spkOut.textContent = `? unknown argument "${a}"`;
        return;
      }
    }
    const got = speakMouth({ ms, speed, mood, tag: 'dev' });
    spkOut.style.color = got ? '#15803d' : '#eab308';
    spkOut.textContent = got
      ? `speaking ${got} ms · ${speed} · ${mood}`
      : 'refused — the face is asleep, or something louder is speaking';
  }

  spkInp.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    runSpeak(spkInp.value || 'speak');
  };

  const spkBtns = el('div', 'dbtns', pane.emotions);
  el('button', '', spkBtns, 'SPEAK').onclick = () => runSpeak(spkInp.value || 'speak');
  el('button', '', spkBtns, 'STOP').onclick = () => {
    stopMouth();
    spkOut.style.color = '';
    spkOut.textContent = 'stopped';
  };
  for (const sp of SPEECH_SPEEDS) {
    el('button', '', spkBtns, sp.toUpperCase()).onclick = () => {
      const parts = (spkInp.value || '').trim().split(/\s+/).filter(Boolean);
      const ms = parts.length && Number(parts[0]) ? Number(parts[0]) : 4000;
      runSpeak(`${ms} ${sp} ${moodFromAffect().mood}`);
    };
  }

  // ---- APPS / SCENES tabs ----
  const appList = el('div', 'dlist', pane.apps);
  const scnList = el('div', 'dlist', pane.scenes);

  function sceneBtn(box: HTMLElement, label: string, id: string): void {
    const active = app.scene === id;
    const b = el('button', active ? 'sel' : '', box);
    el('span', '', b, label);
    el('span', 'tag', b, active ? '<ACTIVE>' : 'LOAD');
    b.onclick = () => {
      showScene(id);
      renderScenes();
    };
  }

  function renderScenes(): void {
    const f = filter.value.toLowerCase();
    appList.innerHTML = '';
    for (const [cap, ids] of APP_GROUPS) {
      const hits = ids.filter((id) => id.toLowerCase().includes(f));
      if (!hits.length) continue;
      el('div', 'dsec', appList, `> ${cap}`);
      for (const id of hits) sceneBtn(appList, id.toUpperCase(), id);
    }
    scnList.innerHTML = '';
    for (const id of SCENE_LIST.filter((s) => s.toLowerCase().includes(f))) {
      sceneBtn(scnList, id.toUpperCase(), id);
    }
  }

  renderCatalog = buildCatalog(pane.catalog, filter, () => activeTab === 'catalog' && dbg.classList.contains('open'));
  renderEmotions();
  renderScenes();
  queryPerms();
  apply();

  // live stats; skipped entirely while the window is shut so it costs nothing
  setInterval(() => {
    if (!dbg.classList.contains('open') || collapsed) return;

    sysStats.innerHTML = '';
    for (const [k, v] of sysRows()) {
      const r = el('div', 'drow', sysStats);
      el('span', 'k', r, k);
      el('span', 'v', r, v);
    }

    permBox.innerHTML = '';
    for (const [k, v] of Object.entries(perms)) {
      const r = el('div', 'drow', permBox);
      r.style.border = 'none';
      r.style.padding = '2px 0';
      el('span', 'k', r, k.toUpperCase());
      const vv = el('span', `v ${stateCls(v)}`, r, v);
      vv.style.fontWeight = '700';
    }

    aiKV.innerHTML = '';
    const p = PROVIDERS[S.provider];
    const u = lastUsage;
    const rows: [string, string][] = [
      ['ROUTE', S.useBackend ? 'BACKEND PROXY' : directAllowed() ? 'DIRECT (DEV)' : 'NONE'],
      // in backend mode this is what the server actually used, not what we asked for
      ['MODEL', S.useBackend ? activeModel || '—' : `${p.name} · ${S.models[S.provider]}`],
      ['BALANCE', S.useBackend ? creditsLabel() || '—' : 'N/A'],
      ['LAST CALL', u ? `${u.in_tokens}→${u.out_tokens} tok${u.estimated ? ' (est)' : ''}` : '—'],
      ['LAST COST', u ? `$${(u.cost_micros / 1e6).toFixed(5)}` : '—'],
      ['KEY', S.devDirectKeys && S.keys[S.provider] ? `•••${S.keys[S.provider].slice(-4)}` : 'NONE'],
      ['PERSONA', S.persona.toUpperCase()],
      ['TTS', ttsVoiceLabel()],
      ['HISTORY', `${chatHistory().length} MSG`],
    ];
    for (const [k, v] of rows) {
      const r = el('div', 'drow', aiKV);
      el('span', 'k', r, k);
      el('span', 'v', r, v);
    }

    if (document.activeElement !== spkInp) {
      const left = speechLeft();
      if (left > 0) spkOut.textContent = `speaking · ${Math.round(left)} ms left · ${speechOwner() || 'unnamed'}`;
    }

    rawPre.textContent = lastRaw || '> raw model output…';
    if (document.activeElement !== modelInp) modelInp.value = S.models[S.provider];
    if (document.activeElement !== keyInp) keyInp.value = S.keys[S.provider] ?? '';
  }, 500);
}
