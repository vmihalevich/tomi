import { S, save } from '@/settings/store';
import { app } from '@/app/state';
import { t } from '@/i18n';
import { stopAudio } from '@/audio/tts';
import { selectEmotion } from '@/core/loop';
import { login, signedIn, ApiError } from '@/ai/backend';
import { pushProfile } from '@/ai/profile-sync';
import { refreshAccount, explainError } from '@/ai/client';
import { syncMemory } from '@/memory';
import { showAnswer } from './reply';
import { setStatus } from './status';
import { showQuick, hideQuick } from './quickbar';
import { dom } from './dom';
import { setAllowed } from '@/platform/senses';

let refreshPanels: () => void = () => {};
export function onProfileChange(fn: () => void): void {
  refreshPanels = fn;
}

const SKIP = /^(\.|-|skip|пропустить)$/i;

// ---- first meeting: name → age → account. Three answers, then Tomi talks. ----
const OB = { step: 0 };

/**
 * Age as a range, not a number: the range is what the server needs to pick a tone (a friend
 * for a child, a patient companion for a senior), and a child tapping "under 13" is better
 * than a child typing an exact age into a stranger's form. A typed number still works.
 */
const AGE_RANGES: { k: string; l: () => string }[] = [
  { k: '0-12', l: () => t('obAgeKid') },
  { k: '13-17', l: () => '13–17' },
  { k: '18-34', l: () => '18–34' },
  { k: '35-44', l: () => '35–44' },
  { k: '45-64', l: () => '45–64' },
  { k: '65+', l: () => '65+' },
];

const named = (): string => (S.user.name ? `, ${S.user.name}` : '');

export function startOnboarding(): void {
  app.onboarding = true;
  OB.step = 0;
  stopAudio();
  showAnswer(t('obName'), 'HAPPY', true);
  setStatus(t('obHint2'));
  showQuick([{ l: t('skip'), v: '.' }]);
}

function askAge(again = false): void {
  OB.step = 1;
  showAnswer(t('obAgeQ', { name: named() }), again ? 'SKEPTICAL' : 'CURIOUS', true);
  showQuick([
    ...AGE_RANGES.map((r) => ({ l: r.l(), fn: () => setAge('', r.k) })),
    { l: t('skip'), fn: () => setAge('', '') },
  ]);
}

function setAge(age: string, range: string): void {
  S.user.age = age;
  S.user.ageRange = range;
  save();
  askSenses();
}

/**
 * Camera and sound are asked for in words before the browser ever asks: the answer sets the
 * two privacy switches, and only a yes leads to a permission prompt later, on first use.
 */
function askSenses(): void {
  OB.step = 3;
  showAnswer(t('obSenses', { name: named() }), 'CURIOUS', true);
  const answer = (mic: boolean, cam: boolean) => (): void => {
    setAllowed('mic', mic);
    setAllowed('cam', cam);
    askAccount();
  };
  showQuick([
    { l: t('obSensesBoth'), fn: answer(true, true) },
    { l: t('obSensesMic'), fn: answer(true, false) },
    { l: t('obSensesCam'), fn: answer(false, true) },
    { l: t('obSensesNo'), fn: answer(false, false) },
  ]);
}

function handleOnboarding(msg: string): void {
  const skip = SKIP.test(msg);
  if (OB.step === 0) {
    if (!skip) S.user.name = msg.slice(0, 40);
    save();
    askAge();
    return;
  }
  if (OB.step === 1) {
    if (skip) return setAge('', '');
    const n = parseInt(msg.replace(/\D/g, ''), 10);
    if (n >= 1 && n <= 120) return setAge(String(n), '');
    askAge(true);
    return;
  }
  if (OB.step === 3) {
    // a typed answer: a plain yes allows both, anything else leaves both off
    const yes = /^(да|ага|конечно|можно|yes|sure|ok)/i.test(msg.trim());
    setAllowed('mic', yes);
    setAllowed('cam', yes);
    askAccount();
    return;
  }
  // a line typed at the account question: the answer is "later"
  finishOnboarding();
}

/**
 * Without an account the bot cannot answer at all, so the account is part of the meeting
 * rather than a wall hit on the first message. The line also says where the talks are kept —
 * the old setup asked a four-way storage question here, before the person had a reason to care.
 */
function askAccount(): void {
  OB.step = 4;
  if (signedIn()) return finishOnboarding();
  showAnswer(t('obAcct', { name: named() }), 'CURIOUS', true);
  showQuick([
    { l: t('obAcctNew'), fn: () => startAuth(true, finishOnboarding) },
    { l: t('obAcctHave'), fn: () => startAuth(false, finishOnboarding) },
    { l: t('obLater'), fn: finishOnboarding },
  ]);
}

function finishOnboarding(): void {
  app.onboarding = false;
  S.onboarded = true;
  S.toured = true;
  save();
  setStatus('');
  hideQuick();
  // calm on purpose: most people reach this by skipping, and a party for a skip rings false
  showAnswer(t('obReady', { name: named() }), 'SMILE');
  refreshPanels();
  if (signedIn()) void pushProfile();
}

// ---- sign-in and sign-up, conducted in the chat input; the password field flips to type=password ----
type AuthStep = 'email' | 'pass' | 'confirm';

const AU = {
  active: false,
  step: 'email' as AuthStep,
  email: '',
  pass: '',
  register: false,
  /** the first meeting continues here after sign-in or a skip, instead of a bare "welcome" */
  then: null as (() => void) | null,
};

/** The server's own rule (routes/auth.ts), so a hopeless password never costs a round trip. */
const MIN_PASS = 8;

export const authActive = (): boolean => AU.active;

/**
 * `register` picks which of the two doors this is, and both are now offered side by side.
 * Signing up used to be reachable only by failing a sign-in, which meant the flow had to
 * guess from a 401 whether the account existed — a guess the server deliberately refuses to
 * confirm, and one that told everyone who mistyped a password that they had no account.
 */
export function startAuth(register = false, then: (() => void) | null = null): void {
  AU.active = true;
  AU.then = then;
  AU.email = '';
  AU.pass = '';
  AU.register = register;
  stopAudio();
  askEmail();
}

function askEmail(): void {
  AU.step = 'email';
  AU.pass = '';
  dom.input.type = 'text';
  showAnswer(AU.register ? t('obEmailNew') : t('obEmail'), 'CURIOUS', true);
  setStatus(t('obHint'));
  showQuick([
    AU.register
      ? { l: t('login'), fn: () => { AU.register = false; askEmail(); } }
      : { l: t('regBtn'), fn: () => { AU.register = true; askEmail(); } },
    { l: t('skip'), v: '.' },
  ]);
}

/** `note` replaces the prompt after a failed attempt, so the reason stays on screen. */
function askPassword(note?: string): void {
  AU.step = 'pass';
  AU.pass = '';
  dom.input.type = 'password';
  showAnswer(note ?? (AU.register ? t('obPassNew') : t('obPass')), note ? 'SAD' : 'THINKING', true);
  setStatus(t('obHint'));
  showQuick([{ l: t('skip'), v: '.' }]);
}

/**
 * A signup has one hidden field and no way back: there is no password recovery here, so a
 * typo used to buy an account nobody could ever sign into. Asking twice costs one line.
 */
function askConfirm(): void {
  AU.step = 'confirm';
  dom.input.type = 'password';
  showAnswer(t('obPass2'), 'CURIOUS', true);
  showQuick([{ l: t('skip'), v: '.' }]);
}

function endAuth(): void {
  AU.active = false;
  AU.then = null;
  AU.pass = '';
  AU.register = false;
  dom.input.type = 'text';
  setStatus('');
  hideQuick();
}

async function tryAuth(): Promise<void> {
  const register = AU.register;
  try {
    await login(AU.email, AU.pass, register);
    const then = AU.then;
    endAuth();
    void refreshAccount();
    if (then) {
      then();
    } else {
      // core dictionaries not shadowed in extra still carry an `{email}` slot
      showAnswer(t('authOk', { email: '' }), 'SMILE');
      void pushProfile();
    }
    void syncMemory().catch((e: unknown) => {
      const m = explainError(e);
      setStatus(`${t('error')}: ${t(m.key, m.params)}`, 4000);
    });
    refreshPanels();
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
    if (!register && err.status === 401) {
      // The server answers a wrong password and an unknown address with the same 401, on
      // purpose. Reading "no account here" out of that ambiguity was the client inventing a
      // fact — and telling someone who fat-fingered a password that their account was gone.
      // The wording stays as undecided as the answer, and both ways on are offered instead.
      showAnswer(t('authBad'), 'CONFUSED', true);
      showQuick([
        { l: t('retry'), fn: () => askPassword() },
        { l: t('regBtn'), fn: () => { AU.register = true; askPassword(); } },
        { l: t('authOther'), fn: () => askEmail() },
        { l: t('skip'), v: '.' },
      ]);
    } else if (err.status === 400) {
      // A refusal of the credentials themselves, before any attempt was made. Dropping out
      // of the flow here sent the user back to typing the email for a password problem.
      askPassword(t('authReject'));
      showQuick([
        { l: t('authOther'), fn: () => askEmail() },
        { l: t('skip'), v: '.' },
      ]);
    } else if (register && err.status === 202) {
      // The signup was accepted without a session, which is what the server answers for an
      // address that already has an account — deliberately worded so that asking does not
      // reveal who is registered. Offer the way through rather than a dead end.
      showAnswer(t('errSignupPending'), 'CURIOUS', true);
      showQuick([
        { l: t('login'), fn: () => { AU.register = false; void tryAuth(); } },
        { l: t('skip'), v: '.' },
      ]);
    } else if (err.status === 0 || err.status === 429 || err.status >= 500) {
      // the credentials were never judged — dropping the user out of the flow here would
      // make them retype the email for a fault that is entirely on our side
      showAnswer(t(err.key), 'SAD', true);
      setStatus(t('obHint'));
      dom.input.type = 'password'; // still on the password step; a retype must stay hidden
      showQuick([
        { l: t('retry'), fn: () => void tryAuth() },
        { l: t('skip'), v: '.' },
      ]);
    } else {
      showAnswer(`${t('error')}: ${t(err.key)}`, 'SAD');
      endAuth();
    }
  }
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function handleAuth(msg: string): void {
  if (msg === '.') {
    const then = AU.then;
    endAuth();
    if (then) then();
    else selectEmotion('NEUTRAL');
    return;
  }

  if (AU.step === 'email') {
    if (!EMAIL.test(msg)) {
      showAnswer(AU.register ? t('obEmailNew') : t('obEmail'), 'SKEPTICAL', true);
      return;
    }
    AU.email = msg.toLowerCase();
    askPassword();
    return;
  }

  if (AU.step === 'pass') {
    // checked here as well as on the server: a 400 costs a round trip and arrives without
    // anything the user can act on
    if (msg.length < MIN_PASS) {
      showAnswer(t('authShort'), 'SKEPTICAL', true);
      return;
    }
    AU.pass = msg;
    if (AU.register) {
      askConfirm();
      return;
    }
    dom.input.type = 'text';
    void tryAuth();
    return;
  }

  // 'confirm', which only the signup reaches: a mismatch means the password itself is in
  // doubt, so both fields are taken again rather than just this one
  if (msg !== AU.pass) {
    askPassword(t('authMismatch'));
    return;
  }
  dom.input.type = 'text';
  void tryAuth();
}

/**
 * Intercept a chat submission if a scripted flow owns the input.
 * Returns true when the message was consumed.
 */
export function interceptSubmit(msg: string): boolean {
  if (AU.active) {
    handleAuth(msg);
    return true;
  }
  if (app.onboarding) {
    handleOnboarding(msg);
    return true;
  }
  return false;
}
