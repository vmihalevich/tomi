import { S, save } from '@/settings/store';
import { PROVIDERS } from '@/config/providers';
import { PERSONAS } from '@/config/personas';
import { t, type TKey } from '@/i18n';
import { ttsEngine, speak } from '@/audio/tts';
import { chooseVoice, onVoices, voicesForLang } from '@/audio/speech-synth';
import { directAllowed } from '@/ai/direct';
import {
  signedIn, currentAccount, loadAccount, loadModels, modelList, modelListProblem, selectModel,
} from '@/ai/backend';
import { explainError } from '@/ai/client';
import { el } from '../dom';
import { gridSelect, toggle, help, onRefresh, refreshControls } from '../controls';

/** A provider's voice id as a name: `alloy` → `Alloy`. */
const voiceName = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** One cell of a picker grid, with the long-label handling `gridSelect` has no room for. */
function cell(g: HTMLElement, label: string, on: boolean, pick: () => void, raw = false): void {
  const b = el('button', on ? 'sel' : '', g);
  b.type = 'button';
  // model labels run long ("Claude 3.5 Haiku (20241022)"): clamped to two lines in CSS
  const name = el('b', 'clamp', b, label);
  b.title = label;
  // a model's own name ("GLM 4.6") is not ours to re-case
  if (raw) name.dataset.raw = '';
  b.setAttribute('aria-pressed', String(on));
  b.onclick = pick;
}

/**
 * Which brain — as a preference, not an order.
 *
 * `/api/chat` still names no model: that parameter was the hole through which any account
 * could burn the most expensive model on the market on someone else's key. What is chosen
 * here is a wish stored against the account, and the server remains free to answer with
 * something else — which is what the note beside the label says out loud.
 */
function buildModels(p: HTMLElement): void {
  const wrap = el('div', '', p);
  const err = el('div', 'cnote cerr', p);

  const fail = (e: unknown): void => {
    err.textContent = `${t('error')}: ${t(explainError(e).key)}`;
    err.style.display = '';
  };

  onRefresh(() => {
    wrap.innerHTML = '';
    if (!err.textContent) err.style.display = 'none';
    if (!S.useBackend || !signedIn()) return;
    void loadAccount();
    void loadModels();

    const list = modelList();
    if (!list.length) {
      const why = modelListProblem();
      if (why) el('div', 'cnote', wrap, t(why));
      return;
    }

    el('label', 'glabel', wrap, t('modelLbl'));
    const g = el('div', 'gs-grid c2', wrap);
    const choose = (id: number | null): void => {
      err.textContent = '';
      selectModel(id).catch(fail);
    };

    // AUTO hands the choice back to the server. It lights up only when nothing else does —
    // which is the case where the default model was switched off and a fallback answers.
    cell(g, t('modelAuto'), !list.some((m) => m.selected), () => choose(null));
    for (const m of list) cell(g, m.label, m.selected, () => choose(m.id), true);
    help(wrap, t('modelNote'));
  });
}

/** AI: which brain, what personality, and what Tomi knows about you. */
export function buildAI(p: HTMLElement): void {
  buildModels(p);

  gridSelect(p, t('personality'),
    (Object.keys(PERSONAS) as (keyof typeof PERSONAS)[]).map((k) => ({ k, l: t(`p_${k}` as TKey) })),
    () => S.persona, (v) => (S.persona = v), true);

  const about = el('div', '', p);
  el('label', 'glabel', about, t('about'));
  const ta = el('textarea', 'cinp', about);
  ta.placeholder = t('aboutPh');
  // the ceiling belongs where it is reached; unbounded, an over-long paste here broke every
  // later chat with an error that named nothing about this field
  ta.maxLength = 1200;
  ta.value = S.userProfile;
  ta.oninput = () => {
    S.userProfile = ta.value;
    save();
  };

  toggle(p, t('cmd'), () => S.cmdOn, (v) => (S.cmdOn = v));
  // the debug CLI and direct keys exist only in a dev build
  if (import.meta.env.DEV) el('div', 'cnote', p, t('keysNote'));
}

/**
 * Is the server voice on offer at all? Through the backend it takes a voice row switched on;
 * on the localhost development path, the user's own provider has to be able to speak.
 */
function serverVoiceOffered(): boolean {
  if (S.useBackend && signedIn()) {
    // no account figures yet: keep the option and let a refusal come from the server
    return currentAccount()?.server.tts ?? true;
  }
  return directAllowed() && PROVIDERS[S.provider].tts;
}

/** What to say underneath the engine choice. */
function voiceNote(): TKey | null {
  if (serverVoiceOffered()) return 'ttsHint';
  // localised here rather than arriving as the provider's English
  return S.useBackend && signedIn() ? 'errTtsOff' : null;
}

/** VOICE: spoken replies and interface sounds. */
export function buildVoice(p: HTMLElement): void {
  toggle(p, t('voiceReplies'), () => S.voiceOn, (v) => (S.voiceOn = v));

  const hideWrap = el('div', '', p);
  toggle(hideWrap, t('hideText'), () => S.hideText, (v) => (S.hideText = v));

  const engineWrap = el('div', '', p);
  const voiceWrap = el('div', '', p);
  // the platform hands over its voice list asynchronously — in Chrome, after this panel has
  // already been built. The panel itself is built once, so this subscription lives as long.
  onVoices(refreshControls);

  onRefresh(() => {
    const serverOk = serverVoiceOffered();
    // With the server voice switched off the option is gone from the panel, and a setting left
    // pointing at it would fail on every reply with nothing on screen able to change it back.
    if (!serverOk && S.ttsEngine === 'server') {
      S.ttsEngine = 'auto';
      save();
    }

    const engine = ttsEngine();
    hideWrap.style.display = S.voiceOn && engine ? '' : 'none';
    engineWrap.style.display = S.voiceOn ? '' : 'none';
    engineWrap.innerHTML = '';
    voiceWrap.innerHTML = '';
    if (!S.voiceOn) return;

    const engines: { k: 'auto' | 'browser' | 'server'; l: string }[] = [
      { k: 'auto', l: t('sttAuto') },
      { k: 'browser', l: t('ttsBrowser') },
    ];
    if (serverOk) engines.push({ k: 'server', l: t('ttsServer') });

    el('label', 'glabel', engineWrap, t('ttsEngine'));
    const eg = el('div', `gs-grid${engines.length > 2 ? ' c3' : ''}`, engineWrap);
    for (const it of engines) {
      cell(eg, it.l, S.ttsEngine === it.k, () => {
        S.ttsEngine = it.k;
        save();
        refreshControls();
      });
    }
    const note = voiceNote();
    if (note) help(engineWrap, t(note));

    if (!engine) {
      el('div', 'cnote', voiceWrap, t('ttsNone'));
      return;
    }

    if (engine === 'browser') {
      const voices = voicesForLang();
      if (!voices.length) {
        el('div', 'cnote', voiceWrap, t('ttsNoVoice'));
        return;
      }
      el('label', 'glabel', voiceWrap, `${t('voice')} · ${t('ttsBrowser')}`);
      const g = el('div', 'gs-grid c2', voiceWrap);
      const current = chooseVoice();
      for (const v of voices) {
        const b = el('button', current?.voiceURI === v.voiceURI ? 'sel' : '', g);
        // the platform name is long and inconsistent ("Microsoft Irina Desktop - Russian")
        el('b', '', b, v.name.replace(/\s*\(.*\)$/, '').slice(0, 22));
        b.onclick = () => {
          S.voices.browser = v.voiceURI;
          save();
          refreshControls();
          // hearing it is the only way to choose one
          speak(t('ttsSample')).catch(() => {
            /* a voice that refuses to speak is its own answer */
          });
        };
      }
      return;
    }

    const prov = PROVIDERS[S.provider];
    if ('voices' in prov) {
      el('label', 'glabel', voiceWrap, `${t('voice')} · ${prov.name}`);
      const g = el('div', 'gs-grid c3', voiceWrap);
      for (const v of prov.voices) {
        const sel = (S.voices[S.provider] || prov.voices[0]) === v;
        const b = el('button', sel ? 'sel' : '', g);
        el('b', '', b, voiceName(v));
        b.onclick = () => {
          S.voices[S.provider] = v;
          save();
          refreshControls();
        };
      }
    }
  });

  const stt = gridSelect(p, t('sttEngine'), [
    { k: 'auto' as const, l: t('sttAuto') },
    { k: 'browser' as const, l: t('sttBrowser') },
    { k: 'server' as const, l: t('sttServer') },
    { k: 'hybrid' as const, l: t('sttHybrid') },
  ], () => S.sttEngine, (v) => (S.sttEngine = v));
  help(stt, t('sttHint'), t('sttHybridHint'));

  toggle(p, t('sounds'), () => S.soundsOn, (v) => (S.soundsOn = v));
}
