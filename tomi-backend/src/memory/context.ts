import { log } from '../log.js';
import type { PromptFact, PromptProfile, PromptSummary } from '../ai/prompt-user.js';
import { alwaysOnFacts, day, recallForTurn, recentLifeFacts, turnState } from './recall.js';
import type { FactRow } from './facts.js';
import { recentSummaries } from './summaries.js';
import { adoptClientProfile, profileForTurn, promptProfile, type ClientProfile } from './profile.js';

/** Summaries shown as "previous conversations". */
const PROMPT_SUMMARIES = 3;
/** Searched facts per turn, on top of the always-on ones. */
const RECALL_LIMIT = 16;
/** Recent events/projects/states offered on the first turn of a new session. */
const RECENT_FACTS = 3;

export interface TurnMemory {
  profile: PromptProfile;
  memory: PromptFact[];
  /** first turn of a new session only: what is going on in their life lately */
  recent: PromptFact[];
  /** what was recalled, for the retrieval log and the usefulness signal */
  factIds: number[];
  /** the part of factIds offered as threads to pick up (`recent`) */
  offeredIds: number[];
  /** no open session behind this turn, so a new conversation starts here */
  fresh: boolean;
  /** ISO time of their previous turn; null when there was none or memory is off */
  lastTalkAt: string | null;
  working: string | null;
  summaries: PromptSummary[];
  /** null when it could not be read — the tool gate then treats memory as off */
  memoryMode: string | null;
}

/** What the prompt gets when the server knows nothing, or could not find out. */
export function clientOnlyMemory(client: ClientProfile | undefined): TurnMemory {
  return {
    profile: promptProfile(null, client), memory: [], recent: [], factIds: [], offeredIds: [],
    fresh: false, lastTalkAt: null, working: null, summaries: [], memoryMode: null,
  };
}

const toPrompt = (f: FactRow): PromptFact =>
  ({ kind: f.kind, subject: f.subject, content: f.content, date: day(f.last_confirmed_at) });

/**
 * What the server knows about this user for this turn: profile, durable facts, what the
 * session is currently about and how the last conversations went.
 *
 * The server profile is the source of truth; the client's per-request profile only fills
 * fields the server does not have, and is adopted into an empty profile once, so existing
 * users move over without typing anything again.
 *
 * Every read that does not depend on another starts at once; only the search waits, because
 * its query includes the session topic. Reads for a user whose memory turns out to be off
 * are discarded unused — they are cheap, and waiting for the mode first costs a round trip.
 */
export async function memoryContext(
  userId: number,
  sessionId: number | null,
  lastMessage: string,
  client: ClientProfile | undefined,
  now: Date = new Date(),
): Promise<TurnMemory> {
  const quiet = <T>(p: Promise<T>): Promise<T> => {
    p.catch(() => {});
    return p;
  };
  const stateP = quiet(turnState(userId, sessionId));
  const alwaysP = quiet(alwaysOnFacts(userId));
  const recentP = sessionId ? null : quiet(recentLifeFacts(userId, RECENT_FACTS));

  const turn = await profileForTurn(userId);
  const off = turn.memoryMode === 'off';

  let stored = turn.profile;
  if (!stored && !off) {
    try {
      stored = await adoptClientProfile(userId, client);
    } catch (e) {
      log.warn('adopting the client profile failed', { user: userId, err: (e as Error).message });
    }
  }
  const out: TurnMemory = {
    ...clientOnlyMemory(client),
    profile: promptProfile(stored, client, now, { hideExtracted: off }),
    memoryMode: turn.memoryMode,
  };
  if (off) return out;

  // Recall is the part that touches embeddings and can hiccup; losing it must not cost the
  // turn its profile, which is already in hand.
  try {
    const summaries = quiet(recentSummaries(userId, PROMPT_SUMMARIES, sessionId));
    const { workingState: ws, hasEmbeddings, open, lastTalkAt } = await stateP;
    out.fresh = !open;
    out.lastTalkAt = lastTalkAt;
    // a client left open overnight resends the id of a session that has since closed
    const lately = recentP ?? (open ? null : quiet(recentLifeFacts(userId, RECENT_FACTS)));
    const topic: string | null = ws?.topic ?? null;
    if (ws) {
      out.working = [ws.topic && `topic: ${ws.topic}`, ws.mood && `mood: ${ws.mood}`,
        Array.isArray(ws.open_loops) && ws.open_loops.length && `you promised: ${ws.open_loops.join('; ')}`]
        .filter(Boolean).join('; ') || null;
    }

    const recalled = await recallForTurn({
      userId, lastMessage, topic, limit: RECALL_LIMIT,
      always: alwaysP, hasEmbeddings,
    });
    out.memory = recalled.facts;
    out.factIds = recalled.factIds;

    if (lately) {
      const seen = new Set(out.factIds);
      const recent = (await lately).filter((f) => !seen.has(f.id));
      out.recent = recent.map(toPrompt);
      out.offeredIds = recent.map((f) => f.id);
      out.factIds = [...out.factIds, ...out.offeredIds];
    }

    if (summaries) out.summaries = (await summaries).map((s) => ({ content: s.content, at: s.at }));
  } catch (e) {
    log.warn('memory recall failed; answering with the profile only', { user: userId, err: (e as Error).message });
  }
  return out;
}
