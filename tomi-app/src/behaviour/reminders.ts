import { app } from '@/app/state';
import { S } from '@/settings/store';
import { t } from '@/i18n';
import { randNeutral } from '@/face/state';
import { showAnswer } from '@/ui/reply';
import { playSnd } from '@/audio/sounds';
import { api, signedIn, onAccountChange } from '@/ai/backend';
import { claimFace, PRIORITY } from './index';

/*
 * Reminders the model set with reminders_create. The server only stores them; saying one is a
 * local phrase — no model call when a reminder fires, so a
 * reminder costs nothing at the moment it matters and works with the balance at zero.
 */

interface Reminder {
  id: number | string;
  text: string;
  due_at: string;
}

/** Only the next day is armed; the list is re-read far more often than that. */
const HORIZON_MS = 24 * 3600_000;
const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 5_000;
/** a reminder this far past due was missed while the app was closed, and says so */
const LATE_MS = 2 * 60_000;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const queue: Reminder[] = [];
/** said this session: a refresh racing the done-POST would otherwise re-arm it */
const said = new Set<string>();
let retry: ReturnType<typeof setTimeout> | undefined;

export async function refreshReminders(): Promise<void> {
  if (!S.useBackend || !signedIn()) {
    for (const h of timers.values()) clearTimeout(h);
    timers.clear();
    return;
  }
  let rows: Reminder[];
  try {
    rows = (await api<{ reminders: Reminder[] }>('/api/reminders')).reminders ?? [];
  } catch {
    return; // offline: the timers already armed keep their word
  }
  const now = Date.now();
  const live = new Set<string>();
  for (const r of rows) {
    const key = String(r.id);
    const due = Date.parse(r.due_at);
    if (!Number.isFinite(due) || due - now > HORIZON_MS) continue;
    live.add(key);
    if (said.has(key) || timers.has(key) || queue.some((q) => String(q.id) === key)) continue;
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      queue.push(r);
      deliver();
    }, Math.max(0, due - now)));
  }
  // cancelled from another device, or by the model in a later turn
  for (const [key, h] of timers) {
    if (!live.has(key)) {
      clearTimeout(h);
      timers.delete(key);
    }
  }
}

/** Waits for a moment when a line can be heard: tab visible, nobody mid-sentence. */
function deliver(): void {
  clearTimeout(retry);
  if (!queue.length) return;
  if (document.hidden || app.busy || app.onboarding || app.chatActive || app.speaking) {
    retry = setTimeout(deliver, RETRY_MS);
    return;
  }
  const r = queue.shift()!;
  said.add(String(r.id));
  const late = Date.now() - Date.parse(r.due_at) > LATE_MS;
  // reaction outranks sleep, so a dozing face wakes up to say it
  claimFace('SURPRISED', { priority: PRIORITY.reaction, holdMs: 3500, revertTo: randNeutral() });
  showAnswer(t(late ? 'remLate' : 'remNow', { txt: r.text }));
  playSnd('think');
  void api(`/api/reminders/${encodeURIComponent(String(r.id))}/done`, { method: 'POST' }).catch(() => {
    /* marked again next time; a reminder said twice beats one never said */
  });
  if (queue.length) retry = setTimeout(deliver, RETRY_MS);
}

export function initReminders(): void {
  void refreshReminders();
  setInterval(() => void refreshReminders(), REFRESH_MS);
  onAccountChange(() => void refreshReminders());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void refreshReminders();
      deliver();
    }
  });
}
