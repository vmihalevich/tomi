import { app } from '@/app/state';
import { S, save } from '@/settings/store';
import { t } from '@/i18n';
import { getEmotion, randNeutral } from '@/face/state';
import { showAnswer } from '@/ui/reply';
import { api, signedIn } from '@/ai/backend';
import { claimFace, PRIORITY } from './index';
import { affect, nudge } from './affect';
import { occasionToday, holidayToday, type MemoryFact } from './occasions';
import { publishMemoryCues } from './signals';
import { companySpoke, welcome } from './company';
import { PROACTIVE } from './proactive-model';

/**
 * Speaking first — carefully.
 *
 * A companion that never opens its mouth unprompted is a search box with a face. The
 * trap is that every unprompted line, if it went to the model, would spend the user's
 * credits without the user doing anything: a bot that chats to itself overnight can empty
 * a month's allowance while nobody is watching.
 *
 * So this only ever says lines that are already translated and stored locally. It costs
 * nothing, it works offline, and it cannot be talked into anything. Lines the model writes on
 * its own initiative live in `behaviour/initiative.ts`, behind `S.proactive`, a signed-in
 * backend and two daily ceilings; while that route exists the idle line here stays quiet and
 * only the opening greetings below still speak.
 *
 * The rest is restraint: only while the tab is visible, never while asleep, never during a
 * conversation, at most a few times a day, and never at night.
 */

// Every threshold below lives in ./proactive-model.ts — see the note there for why it is a
// data module and not a block of constants in this file.

let lastSpoke = 0;
let spokenToday = 0;
let dayStamp = new Date().toDateString();

function allowed(now: number, idleFor: number): boolean {
  if (!S.proactive || !welcome()) return false;
  if (document.hidden) return false;
  if (app.chatActive || app.busy || app.speaking || app.onboarding || app.voiceMode) return false;
  if (app.scene !== 'face') return false;
  if (getEmotion() === 'SLEEPING') return false;

  const today = new Date().toDateString();
  if (today !== dayStamp) {
    dayStamp = today;
    spokenToday = 0;
  }
  if (spokenToday >= PROACTIVE.maxPerDay) return false;
  if (now - lastSpoke < PROACTIVE.minGapMs) return false;
  if (idleFor < PROACTIVE.idleBeforeMs) return false;

  // nobody wants to be addressed by their phone at three in the morning
  const h = new Date().getHours();
  return h >= PROACTIVE.activeHours.from && h < PROACTIVE.activeHours.to;
}

/** Which of the three lines fits the moment — time of day first, then how long they were gone. */
function line(idleFor: number): { key: 'proIdle' | 'proBack' | 'proEvening'; emotion: string } {
  const h = new Date().getHours();
  if (idleFor > PROACTIVE.backAfterHours * 3600_000) return { key: 'proBack', emotion: 'HAPPY' };
  if (h >= PROACTIVE.eveningFromHour) return { key: 'proEvening', emotion: 'CALM' };
  return { key: 'proIdle', emotion: affect().valence < -0.2 ? 'PENSIVE' : 'CURIOUS' };
}

export function maybeSpeakFirst(now: number, idleFor: number): void {
  if (!allowed(now, idleFor)) return;
  lastSpoke = now;
  spokenToday++;
  companySpoke();

  const { key, emotion } = line(idleFor);
  claimFace(emotion, { priority: PRIORITY.spontaneous, holdMs: 4000, revertTo: randNeutral() });
  showAnswer(t(key));
}

// ---- the opening line: an occasion, a morning ritual, or a promise remembered ----
//
// All three fire shortly after the app opens rather than on the idle timer: a greeting
// twelve minutes in is not a greeting, and "you asked me to remind you" lands while the
// person is still deciding what to do. One line per open, never two — being met at the door
// with several announcements is how a companion turns into a notification centre.
//
// The order is by how much the moment belongs to the user: their birthday first, then a
// holiday, then the daily greeting, then an unfinished promise.

/** the name with its locale's own comma — ', Vova' reads wrong in 早上好 */
function addressed(): string {
  const n = S.user.name.trim();
  if (!n) return '';
  const sep = S.lang === 'ja' ? '、' : S.lang === 'zh' ? '，' : S.lang === 'ar' ? '، ' : ', ';
  return sep + n;
}

let loopFact: { id: number; content: string } | null = null;
let facts: MemoryFact[] = [];

export function initProactive(): void {
  // one cheap authenticated read per load, no model anywhere near it: is there an open
  // promise worth bringing up, and is today a day worth mentioning? (extract.ts turns
  // unfinished open_loops into week-long 'event' facts when a session closes — this is
  // where they resurface)
  if (S.useBackend && signedIn()) {
    api<MemoryFact[]>('/api/memory/facts')
      .then((rows) => {
        facts = rows;
        const loop = rows.find(
          (f) => f.kind === 'event' && f.subject === 'open promise' && f.id !== S.lastLoopFact,
        );
        if (loop) loopFact = { id: loop.id, content: loop.content };
        // the face layer gets to know about both without a second request and without a
        // model: an unfinished promise and a day worth mentioning are situations, and
        // behaviour/rules.ts has faces for situations
        publishMemoryCues({
          openPromise: Boolean(loop),
          occasion: occasionToday(rows, new Date()) !== null,
        });
      })
      .catch(() => {
        /* memory being unreachable must never break the face */
      });
  }

  setTimeout(() => {
    if (!S.proactive || app.onboarding || app.chatActive || app.busy || document.hidden) return;
    if (app.scene !== 'face' || app.voiceMode || getEmotion() === 'SLEEPING') return;

    const today = new Date().toDateString();
    const h = new Date().getHours();

    // A holiday is worth mentioning at any hour of its own day; the calendar and the
    // birthday are both local, so this costs nothing and works offline.
    // the calendar half needs no facts at all, so it is known even before the memory read
    // lands — or when there is no account to read it from
    if (holidayToday(new Date())) publishMemoryCues({ occasion: true });

    const occasion = S.lastOccasion === today ? null : occasionToday(facts, new Date());
    if (occasion) {
      S.lastOccasion = today;
      save();
      claimFace(occasion.emotion, {
        priority: PRIORITY.spontaneous,
        holdMs: 4500,
        revertTo: randNeutral(),
      });
      showAnswer(t(occasion.key, occasion.named ? { name: addressed() } : undefined));
      nudge(0.3, 0.25);
      return;
    }

    if (S.lastHello !== today && h >= PROACTIVE.morningHours.from && h < PROACTIVE.morningHours.to) {
      S.lastHello = today;
      save();
      claimFace('HAPPY', { priority: PRIORITY.spontaneous, holdMs: 3500, revertTo: randNeutral() });
      showAnswer(t('proMorning', { name: addressed() }));
      nudge(0.15, 0.1);
      return;
    }

    if (loopFact && S.lastLoopFact !== loopFact.id) {
      S.lastLoopFact = loopFact.id;
      save();
      // said once. The face keeps no opinion about a promise that has just been raised out
      // loud — that would be the same reminder twice, in two registers
      publishMemoryCues({ openPromise: false });
      claimFace('CURIOUS', { priority: PRIORITY.spontaneous, holdMs: 4000, revertTo: randNeutral() });
      showAnswer(t('proLoop', { txt: loopFact.content }));
    }
  }, PROACTIVE.openingDelayMs);
}
