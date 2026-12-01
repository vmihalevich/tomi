import { S } from '@/settings/store';
import { api, signedIn, logout, loadAccount, onAccountChange, currentAccount, type Account } from '@/ai/backend';
import { resetSession, creditsLabel, activeModel, onCreditsChange } from '@/ai/client';
import { t, langTag } from '@/i18n';
import { el } from '../dom';
import { toggle, textInput, gridSelect, onRefresh, refreshControls } from '../controls';
import { startOnboarding, startAuth } from '../onboarding';
import { closeCfg } from './panel';
import { pushProfile } from '@/ai/profile-sync';

let pushTimer: ReturnType<typeof setTimeout> | undefined;
/** one PATCH per pause in typing, not one per keystroke */
function pushSoon(): void {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushProfile({ clearEmpty: true }), 1500);
}

/** PROFILE: who you are. Everything remembered about you lives in the MEMORY tab. */
export function buildProfile(p: HTMLElement): void {
  const prof = el('div', '', p);
  el('label', 'glabel', prof, `${t('pName')} · ${t('pGender')} · ${t('pAge')}`);
  const grid = el('div', 'cfields', prof);
  textInput(grid, t('pName'), () => S.user.name, (v) => {
    S.user.name = v;
    pushSoon();
  });
  textInput(grid, t('pGender'), () => S.user.gender, (v) => {
    S.user.gender = v;
    pushSoon();
  });
  textInput(grid, t('pAge'), () => S.user.age, (v) => {
    S.user.age = v;
    // a typed age is more precise than the onboarding range and supersedes it
    if (v) S.user.ageRange = '';
    pushSoon();
  });

  buildCompanion(prof);

  const obBtn = el('button', 'cbtn cgap', prof, t('obBtn'));
  obBtn.onclick = () => {
    closeCfg();
    startOnboarding();
  };
}

/** Tomi's own gender as the server holds it; 'auto' is the server's null. 'n' has no cell. */
type Companion = 'auto' | 'm' | 'f' | 'n';
let companion: Companion = 'auto';
const hasProfileServer = (): boolean => S.useBackend && signedIn();

/** The server owns this field, so the control exists only with a signed-in backend. */
function buildCompanion(parent: HTMLElement): void {
  const box = el('div', '', parent);
  gridSelect(box, t('compLbl'),
    [{ k: 'auto' as Companion, l: t('compAuto') }, { k: 'm' as Companion, l: t('compM') }, { k: 'f' as Companion, l: t('compF') }],
    () => companion,
    (v) => {
      companion = v;
      void api('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ companion_gender: v === 'auto' ? null : v }),
      }).catch(() => showProfile());
    });
  el('div', 'cnote', box, t('compNote'));
  onRefresh(() => (box.style.display = hasProfileServer() ? '' : 'none'));
}

/** Runs when the PROFILE tab opens: the server value may have been set elsewhere. */
export function showProfile(): void {
  if (!hasProfileServer()) return;
  void api<{ profile?: { companion_gender?: string | null } }>('/api/profile')
    .then((r) => {
      const g = r.profile?.companion_gender;
      companion = g === 'm' || g === 'f' || g === 'n' ? g : 'auto';
      refreshControls();
    })
    .catch(() => {});
}

/**
 * Micro-dollars are integers everywhere up to this line; the division is for the eye only
 * and its result never goes back into anything that counts.
 */
function usd(m: number): string {
  const d = m / 1_000_000;
  return d > 0 && d < 0.01 ? `$${d.toFixed(4)}` : `$${Math.max(0, d).toFixed(2)}`;
}

/** The day the allowance comes back, in the reader's language rather than as an ISO stamp. */
function resetDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(langTag(), { day: 'numeric', month: 'long' }).format(d);
  } catch {
    // an exotic tag Intl refuses is not worth losing the date over
    return d.toISOString().slice(0, 10);
  }
}

function row(parent: HTMLElement, label: string, value: string, accent = true): void {
  const r = el('div', 'crow', parent);
  el('span', 'k', r, label);
  el('span', accent ? 'v acc' : 'v', r, value);
}

/**
 * How much of the month is gone, as a shape rather than a number.
 *
 * A ceiling only means something next to how close you are to it — "$0.31" on its own says
 * nothing about whether the next question goes through.
 */
function meter(parent: HTMLElement, spent: number, cap: number): void {
  const track = el('div', 'cmeter', parent);
  const frac = cap > 0 ? spent / cap : 0;
  const fill = el('i', frac >= 1 ? 'over' : '', track);
  fill.style.width = `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(1)}%`;
}

/** Ceiling, what is gone and when it comes back — the figures behind "can I ask". */
function usageCard(parent: HTMLElement, a: Account): void {
  const card = el('div', 'ccard', parent);

  // a ceiling only means something next to how close you are to it
  const cap = a.unlimited ? null : a.monthly_micros;
  if (cap === null) {
    row(card, t('usageLbl'), usd(a.spent_micros), false);
  } else {
    row(card, t('usageLbl'), `${usd(a.spent_micros)} / ${usd(cap)}`, a.spent_micros < cap);
    meter(card, a.spent_micros, cap);
  }

  const left = a.credits_micros;
  if (a.unlimited) row(card, t('balance'), '∞');
  else if (left !== null) row(card, t('balance'), usd(left), left > 0);

  const day = resetDay(a.resets_at);
  if (day) el('div', 'cnote', card, t('resetsOn', { date: day }));

  if ((cap !== null && a.spent_micros >= cap) || (left !== null && left <= 0)) {
    el('div', 'cnote cerr', card, t('capHit'));
  }
}

/** ACCOUNT: sign-in and what the month has cost. */
export function buildAccount(p: HTMLElement): void {
  const authBox = el('div', '', p);
  onRefresh(() => {
    authBox.innerHTML = '';
    const b = el('button', 'cbtn', authBox, t(signedIn() ? 'logout' : 'login'));
    // the address is data — it stays exactly as typed, outside the label's sentence case
    if (signedIn()) el('small', '', b, S.authEmail).dataset.raw = '';
    b.onclick = () => {
      if (signedIn()) {
        logout();
        resetSession();
        refreshControls();
      } else {
        closeCfg();
        startAuth();
      }
    };

    if (!signedIn()) return;
    void loadAccount();

    const a = S.useBackend ? currentAccount() : null;
    if (a) {
      usageCard(authBox, a);
    } else {
      // no usage figures yet — offline, or a server that does not report them
      const bal = el('div', 'ccard crow', authBox);
      el('span', 'k', bal, t('balance'));
      el('span', 'v acc', bal, creditsLabel());
    }

    if (activeModel) el('div', 'cnote', authBox).textContent = `${t('modelLbl')} · ${activeModel}`;
  });
  onCreditsChange(refreshControls);
  onAccountChange(refreshControls);

  toggle(p, t('useBk'), () => S.useBackend, (v) => (S.useBackend = v));
  // the storage mode is a memory decision, not an account one — it lives in the MEMORY tab
  el('div', 'cnote', p, t('memWhere'));
}
