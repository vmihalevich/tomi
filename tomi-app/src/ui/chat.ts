import { S, save } from '@/settings/store';
import { app } from '@/app/state';
import { t, type TKey } from '@/i18n';
import {
  callModel, resetSession, routeStatus, explainError, lastTools,
  loadConversation, saveConversation, onSessionReset, historyKeep,
} from '@/ai/client';
import { ApiError } from '@/ai/backend';
import { parseReply, readReply, earlyCue, withText } from '@/ai/protocol';
import { allowed, setAllowed, onSenseChange } from '@/platform/senses';
import { applySettings } from '@/ai/settings-apply';
import { addNote } from '@/memory';
import { playSnd } from '@/audio/sounds';
import { openSpeech, stopAudio, ttsAvailable, ttsEngine } from '@/audio/tts';
import { startRec, stopRec, listening, sttSupported } from '@/audio/stt';
import {
  moodFromEmotion, playReply, startWaiting, stopWaiting, noteHearing, noteTurn, notePrediction,
  mindHears, mindReconcile, noteAddressed, noteTool, answerSilently,
} from '@/behaviour';
import { showScene } from '@/scenes';
import type { ChatMessage } from '@/ai/types';

import { dom } from './dom';
import { setStatus } from './status';
import { showAnswer, streamAnswer, hideAnswer, replyMakesWay, cutReply } from './reply';
import { soften } from './soft-case';
import { showCmdList, showQuick, hideQuick } from './quickbar';
import { interceptSubmit, authActive, startAuth } from './onboarding';
import { handleCommand, cmdHints, clearHistory } from './commands';

let history: ChatMessage[] = [];
/** last unparsed model output — the debug CLI shows it */
export let lastRaw = '';

export const chatHistory = (): ChatMessage[] => history;

onSessionReset(() => {
  history = [];
  lastRaw = '';
});
clearHistory.fn = resetSession;

/**
 * Where the voice may break into a streamed reply: after the last finished sentence past
 * `from`, or -1. Only inside the first 300 characters — the parsed reply is cut there.
 */
function sentenceEnd(text: string, from: number): number {
  let end = -1;
  for (const m of text.slice(0, 300).matchAll(/[.!?…]+["'»”)\]]*(?=\s)/g)) {
    const e = m.index + m[0].length;
    if (e > from) end = e;
  }
  return end;
}

/**
 * The dead end this fixes: "sign in" with no way to sign in from where the user is standing.
 * Both doors are here, because with only the first one a new user reached the account they
 * do not have yet by failing a sign-in — and the flow then had to invent, out of a
 * deliberately ambiguous 401, the claim that no such account existed.
 */
function offerLogin(): void {
  showQuick([
    { l: t('login'), fn: () => startAuth() },
    { l: t('regBtn'), fn: () => startAuth(true) },
  ]);
}

/** hands the status line back to the voice-only hint once a timed message has expired */
let hintTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Every status write in this module goes through here.
 *
 * Voice-only takes the whole interface off the screen, which leaves this line as the only
 * thing left that can speak — and, since it is tappable there, as the only visible way back
 * out. An empty line has no height and nothing to read, so in that mode it is never left
 * empty: a clear, and a timed message running out, both fall back to the hint.
 */
function status(msg = '', ms?: number): void {
  if (hintTimer) {
    clearTimeout(hintTimer);
    hintTimer = null;
  }
  if (!app.voiceMode) {
    setStatus(msg, ms);
    return;
  }
  if (!msg) {
    setStatus(t('voiceExit'));
    return;
  }
  setStatus(msg, ms);
  if (ms) {
    hintTimer = setTimeout(() => {
      hintTimer = null;
      if (app.voiceMode) setStatus(t('voiceExit'));
    }, ms);
  }
}

/**
 * One word about what happened behind the reply, most telling first. Silent tools (time,
 * arithmetic) stay silent: announcing a lookup nobody would notice is noise.
 */
const TRACE: [string[], TKey][] = [
  [['reminders_create'], 'tlReminder'],
  [['reminders_cancel'], 'tlReminderOff'],
  [['memory_forget'], 'tlForgot'],
  [['memory_remember', 'update_user_profile', 'memory_edit'], 'tlRemembered'],
  [['search_web'], 'tlSearched'],
  [['memory_search', 'chat_search'], 'tlRecalled'],
];
function toolTrace(): TKey | null {
  const ok = new Set(lastTools.filter((x) => x.ok).map((x) => x.name));
  // a reminder that was not saved is said outright, whatever the reply claims
  if (!ok.has('reminders_create') && lastTools.some((x) => x.name === 'reminders_create')) return 'tlReminderFail';
  return TRACE.find(([names]) => names.some((n) => ok.has(n)))?.[1] ?? null;
}

/** The turn being answered. `cut` once the person has spoken over it; `shown` is how far it had got. */
let turn: { cut: boolean; shown: string } | null = null;
/** what they said over it, sent as soon as that turn is out of the way */
let pending: { text: string; voice: boolean } | null = null;

/**
 * The person goes on while Tomi is thinking or talking: he stops and listens. The request in
 * flight is left to finish, since it is already paid for and may have set a reminder.
 */
function interrupt(text: string, voice: boolean): void {
  if (!turn) return;
  pending = { text: pending ? `${pending.text}\n${text}` : text, voice };
  if (!turn.cut) {
    turn.cut = true;
    turn.shown = cutReply();
  }
  stopAudio();
  hideQuick();
  startWaiting(text);
  mindHears(text);
  status(t('thinking'));
}

/** `heard`: the face has already reacted to this message. */
async function sendChat(msg: string, opts: { voice?: boolean; heard?: boolean } = {}): Promise<void> {
  if (app.busy) return;

  const route = routeStatus();
  if (!route.ok) {
    stopWaiting(false);
    showAnswer(route.reason ? t(route.reason.key, route.reason.params) : t('aiFail'), 'CONFUSED');
    if (route.needLogin) offerLogin();
    return;
  }

  app.busy = true;
  hideQuick(); // a spoken reply skips the form, and the model's old choices are stale by now
  status(t('thinking'));
  // varied beats until the first word, shaped by what kind of turn this was; a heavy mood
  // keeps its face and only moves the eyes and the head
  // answering before the last reply was read to its end: he knows where he stopped
  const stopped = cutReply();
  const before = history[history.length - 1];
  if (stopped && before?.role === 'assistant') before.content = withText(before.content, stopped);
  if (!opts.heard) {
    startWaiting(msg);
    mindHears(msg);
  }
  noteTurn();
  history.push({ role: 'user', content: msg });
  const mine = { cut: false, shown: '' };
  turn = mine;

  // a reply still being spoken ends here, so two voices never overlap
  stopAudio();
  const speech = S.voiceOn && ttsAvailable()
    ? openSpeech((e) => status(`${t('voiceFail')}: ${e.message}`, 5000))
    : null;
  // The free synthesiser speaks each sentence as it lands. A paid voice speaks the first one
  // early and the rest in one call at the end: every request bills a provider minimum.
  const perSentence = ttsEngine() === 'browser';
  /** characters of the streamed text already handed to the voice */
  let said = 0;

  try {
    // words on screen, and in the voice, while the model is still writing
    let streamed = '';
    let rewritten = false;
    const onText = (text: string): void => {
      if (!text || mine.cut) return;
      if (!streamed) {
        status();
        stopWaiting(); // words are arriving: back to the mood until the reply names its own
        hideAnswer(); // the last reply must not count as the start of this one
      }
      // the stream is cumulative; one that rewrote what was already spoken stops feeding the voice
      if (!text.startsWith(streamed)) rewritten = true;
      streamed = text;
      streamAnswer(text);
      if (speech && !rewritten && (perSentence || said === 0)) {
        let end = sentenceEnd(text, said);
        if (end < 0 && said === 0) end = firstClauseEnd(text);
        if (end > said) {
          speech.say(text.slice(said, end));
          said = end;
        }
      }
    };
    // the reply's first face as soon as the model commits to it; `done` replans the whole list
    const onMood = (name: string): void => {
      const cue = earlyCue(name);
      if (!cue || mine.cut) return;
      stopWaiting(false);
      playReply([cue]);
    };
    const raw = await callModel(history, {
      voice: opts.voice, onText, onMood, onTool: (name) => { if (!mine.cut) noteTool(name); },
    });
    lastRaw = raw;
    // A provider can answer with nothing — a safety block, or a cut at max_tokens with no text
    // emitted yet. Stored, that empty string becomes an assistant turn the server's own schema
    // refuses (`content` must be non-empty), so every later message 400s until the user finds
    // /clear. Better one honest, already-translated provider error now.
    if (!raw.trim()) throw new ApiError('the model returned an empty reply', 502);
    if (mine.cut) {
      speech?.close();
      settleCut(msg, raw, mine.shown);
      return;
    }
    history.push({ role: 'assistant', content: raw });
    // only the window's worth is ever sent (ai/history-window.ts) and the server keeps the real
    // session; assistant entries are the raw protocol JSON, so anything older is dead weight
    if (history.length > historyKeep()) history = history.slice(-historyKeep());
    saveConversation(history);

    const r = parseReply(raw);
    notePrediction(r.next);
    // showAnswer only draws; the queue owns the face, so the first emotion is not selected
    // twice with two different random variants a frame apart
    if (r.text) {
      if (streamed) streamAnswer(r.text, true);
      else showAnswer(r.text);
    } else answerSilently();
    stopWaiting(false);
    // the local feeling may soften the first face; then smoothed against the faces shown before
    const cues = mindReconcile(r.emotions);
    playReply(cues);
    // the reply's own tone colours the mood, which biases what the face does when idle
    moodFromEmotion(cues[cues.length - 1]?.name);
    if (r.text) noteAddressed(r.text);
    const trace = toolTrace();
    if (trace) status(t(trace), 3000);
    else status();

    if (r.scene) {
      showScene(r.scene, 'model');
      if (r.scene !== 'face') replyMakesWay();
    }
    if (r.sound) playSnd(r.sound);
    if (r.settings) {
      // every rejected key is dropped in silence, so a model asking for a theme that does not
      // exist looks exactly like one that changed nothing — say so at least in the console
      const applied = applySettings(r.settings);
      if (!applied) console.warn('[tomi] every requested setting was rejected:', r.settings);
    }
    if (r.remember) addNote(r.remember);
    if (r.choices.length) showQuick(r.choices.map((c) => ({ l: c, v: c })));
    // what streaming already spoke is not said twice; the parsed text is the streamed one,
    // so the offset carries over
    if (speech && r.text) speech.say(r.text.slice(said));
    speech?.close();
  } catch (e) {
    stopWaiting(false);
    speech?.close();
    // Drop the unanswered user turn — but only if it is still the last entry. Half a dozen
    // statements after the reply landed can throw too (a scene, a sound, a settings apply),
    // and a blind pop() there removed the ASSISTANT turn the model did answer, leaving a
    // dangling user message that made the next request send two user turns in a row.
    if (history[history.length - 1]?.role === 'user') history.pop();
    if (mine.cut && pending) {
      // nobody waits for this answer any more; the question goes along with the next one
      pending.text = `${msg}\n${pending.text}`;
      return;
    }
    const m = explainError(e);
    const text = t(m.key, m.params);
    if (m.detail) console.warn('[tomi] chat failed:', m.detail);
    showAnswer(text, 'SAD');
    // the face already says it; the status line repeats it only when replies are off screen
    if (S.hideText) status(`${t('error')}: ${text}`, 6000);
    else status();
    // an expired token reads like a server failure otherwise — hand back the way in
    if (m.key === 'errSignedOut') offerLogin();
  } finally {
    turn = null;
    app.busy = false;
    const next = pending;
    pending = null;
    if (next) void sendChat(next.text, { voice: next.voice, heard: true });
    else stopWaiting();
  }
}

/**
 * A reply nobody let him finish. Unsaid and without consequences it never happened, and both
 * messages are answered together; otherwise the history keeps what was really said, and what
 * was asked for is still done.
 */
function settleCut(msg: string, raw: string, shown: string): void {
  const r = readReply(raw);
  const acted = lastTools.some((x) => x.ok) || Boolean(r.settings || r.remember);
  if (!shown && !acted) {
    history.pop();
    if (pending) pending.text = `${msg}\n${pending.text}`;
    return;
  }
  history.push({ role: 'assistant', content: withText(raw, shown || null) });
  saveConversation(history);
  if (r.settings) applySettings(r.settings);
  if (r.remember) addNote(r.remember);
  const trace = toolTrace();
  if (trace) status(t(trace), 3000);
}

/**
 * The first piece of a reply may end at a clause rather than a sentence: a long opening
 * sentence otherwise keeps the voice silent until the model has written all of it.
 */
const CLAUSE_MIN = 28;
function firstClauseEnd(text: string): number {
  let end = -1;
  for (const m of text.slice(0, 160).matchAll(/[,;:—–]+(?=\s)/g)) {
    const e = m.index + m[0].length;
    if (e >= CLAUSE_MIN) {
      end = e;
      break;
    }
  }
  return end;
}

// ---- rotating localised placeholder ----
let placeholder = '';
function pickPlaceholder(): void {
  const a = t('phs') as unknown as string[];
  placeholder = Array.isArray(a) ? a[(Math.random() * a.length) | 0] : '';
  if (!listening()) dom.input.placeholder = placeholder;
}

// ---- voice-only mode ----
let lastToggle = 0;

/** The status line is deliberately not in here — see `status()`. */
const chromeEls = (): HTMLElement[] => [dom.btnDbg, dom.btnCfg, dom.lcd, dom.dock];

export function toggleVoice(): void {
  const n = Date.now();
  if (n - lastToggle < 600) return; // dblclick fires alongside touchend
  lastToggle = n;
  if (app.voiceMode) exitVoice();
  else enterVoice();
}

/**
 * The microphone switch is off: nothing is opened, the user is told and offered the switch.
 * The tap on the offer is the yes; `then` retries what was asked for.
 */
function offerMic(then: () => void): void {
  status(t('micOff'), 5000);
  showQuick([{ l: t('micAllow'), fn: () => {
    hideQuick();
    setAllowed('mic', true);
    then();
  } }]);
}

function enterVoice(): void {
  if (!allowed('mic')) {
    offerMic(enterVoice);
    return;
  }
  app.voiceMode = true;
  dom.cfg.dispatchEvent(new CustomEvent('tomi:close'));
  dom.dbg.classList.remove('open');
  for (const e of chromeEls()) {
    e.style.opacity = '0';
    e.style.pointerEvents = 'none';
  }
  dom.voiceDot.classList.add('on');
  syncVoiceKey();

  // Nothing is claimed on screen until the microphone is actually running. The old order
  // faded the status line out first and then wrote "the microphone is unavailable" into it,
  // so a mode that had just swallowed the entire interface failed in complete silence.
  if (!startRec(onVoiceText, onVoiceErr, onVoicePartial)) {
    exitVoice();
    status(t('micFail'), 4000);
    return;
  }

  // The status line is a second way out, as large as the headphones key is small: a double
  // tap is not discoverable enough to be the only alternative on a screen this empty.
  dom.status.style.pointerEvents = 'auto';
  dom.status.style.cursor = 'pointer';
  dom.status.onclick = () => {
    lastToggle = Date.now();
    exitVoice();
  };
  status();
}

function exitVoice(): void {
  app.voiceMode = false;
  stopRec();
  dom.voiceDot.classList.remove('on');
  syncVoiceKey();
  dom.status.onclick = null;
  dom.status.style.pointerEvents = '';
  dom.status.style.cursor = '';
  status();
  for (const e of chromeEls()) {
    e.style.opacity = '';
    e.style.pointerEvents = '';
  }
  syncMicUi();
}

function onVoiceText(text: string): void {
  if (!app.voiceMode) syncMicUi();
  if (app.busy) interrupt(text, true);
  else void sendChat(text, { voice: true });
}

/** The phrase as it is being spoken: Tomi listens visibly, and the words show where they will land. */
function onVoicePartial(text: string): void {
  if (app.busy) return;
  noteHearing();
  if (!app.voiceMode) dom.input.placeholder = text.length > 60 ? `…${text.slice(-58)}` : text;
}

/** Server recognition fails asynchronously — a denied mic, an empty balance, a 503. */
function onVoiceErr(e: import('@/ai/backend').ApiError): void {
  if (e.raw === 'mic-denied') status(t('micFail'), 4000);
  else if (e.status === 503) status(t('sttServerOff'), 4000);
  else status(t(e.key), 4000);
  syncMicUi();
}

/** The headphones key stays on screen in voice-only mode, lit, as the visible way back out. */
function syncVoiceKey(): void {
  dom.btnVoice.classList.toggle('on', app.voiceMode);
  dom.btnVoice.setAttribute('aria-pressed', String(app.voiceMode));
}

function syncMicUi(): void {
  dom.form.classList.toggle('listening', listening());
  dom.input.placeholder = listening() ? soften(t('listening')) : placeholder;
}

export function initChat(): void {
  pickPlaceholder();
  // the switch going off mid-conversation ends voice mode; startRec's own revoker stops the recogniser
  onSenseChange((sense, on) => {
    if (sense !== 'mic') return;
    if (!on && app.voiceMode) exitVoice();
    syncMicUi();
  });

  history = loadConversation();
  // unprompted lines join the history outside a turn; the last state is kept on the way out
  const keep = (): void => {
    if (history.length) saveConversation(history);
  };
  addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) keep();
  });

  dom.form.onsubmit = (e) => {
    e.preventDefault();
    const msg = dom.input.value.trim();
    if (!msg) return;

    const clear = () => {
      dom.input.value = '';
      dom.form.classList.remove('has-text');
    };

    // onboarding and login own the input while they're running
    if (interceptSubmit(msg)) {
      clear();
      pickPlaceholder();
      return;
    }
    if (S.cmdOn && msg.startsWith('/')) {
      clear();
      hideQuick();
      handleCommand(msg);
      pickPlaceholder();
      return;
    }
    clear();
    if (app.busy) {
      interrupt(msg, false);
      return;
    }
    hideQuick();
    stopAudio();
    void sendChat(msg);
    pickPlaceholder();
  };

  dom.input.addEventListener('input', () => {
    const v = dom.input.value;
    dom.form.classList.toggle('has-text', v.trim().length > 0);

    if (S.cmdOn && !app.onboarding && !authActive() && v.startsWith('/')) {
      const head = v.split(' ')[0];
      const hits = v === '/' ? cmdHints() : cmdHints().filter((x) => x.c.startsWith(head));
      if (hits.length && !v.includes(' ')) showCmdList(hits);
      else hideQuick();
    } else if (!app.onboarding && !authActive()) {
      hideQuick();
    }
  });

  dom.btnVoice.onclick = () => {
    lastToggle = 0; // a deliberate press is never the echo of a double tap
    toggleVoice();
  };

  dom.micBtn.onclick = () => {
    if (!listening() && !allowed('mic')) {
      offerMic(() => dom.micBtn.click());
      return;
    }
    if (listening()) stopRec();
    else if (!startRec(onVoiceText, onVoiceErr, onVoicePartial) && !sttSupported()) {
      status(t('sttNo'), 4000);
    }
    syncMicUi();
  };

  // phone shake → dizzy
  //
  // iOS has required an explicit, gesture-triggered permission for motion events since 13,
  // and silently delivers nothing without it — so this feature was dead on every iPhone.
  // The request has to happen inside a real tap, which is why it hangs off the first one.
  const motionCtor = (window as unknown as {
    DeviceMotionEvent?: { requestPermission?: () => Promise<PermissionState> };
  }).DeviceMotionEvent;
  if (typeof motionCtor?.requestPermission === 'function') {
    const ask = (): void => {
      removeEventListener('pointerdown', ask);
      void motionCtor.requestPermission?.().catch(() => {
        /* declined — shaking simply does nothing, as before */
      });
    };
    addEventListener('pointerdown', ask, { once: true });
  }

  let lastShake = 0;
  addEventListener('devicemotion', (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a) return;
    const m = Math.abs(a.x ?? 0) + Math.abs(a.y ?? 0) + Math.abs(a.z ?? 0);
    const now = performance.now();
    if (m > 45 && now - lastShake > 4000) {
      lastShake = now;
      playReply([{ name: 'DIZZY', sec: 3 }], { abrupt: true });
      playSnd('dizzy');
    }
  });

  save();
}
