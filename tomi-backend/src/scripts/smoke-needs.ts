/**
 * Tomi's needs on the server: the turn-context line, the cross-device store and the chat body
 * that feeds both — part of `npm run smoke`.
 */
import { one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { buildTurnContext } from '../ai/prompt.js';
import { needsLine, NEED_LOW } from '../companion/needs.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '46.46.46.46';

export async function needsSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  const fine = { energy: 0.9, social: 0.7, fun: 0.6 };
  check('needs: nothing is said while every need is fine', needsLine(fine) === null && needsLine(undefined) === null);
  const low = needsLine({ energy: 0.1, social: 0.2, fun: NEED_LOW });
  check('needs: low ones become one line, and a need exactly at the threshold is not low',
    !!low && low.includes('sleepy') && low.includes('glad of company') && !low.includes('missed') && !low.includes('bored') && !/\d/.test(low), String(low));
  const ctx = buildTurnContext({ lang: 'en', persona: 'default', needs: { energy: 0.1, social: 1, fun: 1 } });
  check('needs: the line rides in the turn context, not in system', !!ctx?.includes('sleepy'), String(ctx));
  check('needs: fine needs add no turn context at all',
    buildTurnContext({ lang: 'en', persona: 'default', needs: fine }) === null);

  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ('needs@test.io','x','summary') RETURNING id`,
  ))!;
  const tok = signToken({ id: u.id, email: 'needs@test.io', role: 'user', token_version: 0 });

  const none = await call('/api/needs', { token: tok });
  check('GET /api/needs: nothing stored yet', none.status === 200 && none.body.needs === null, JSON.stringify(none.body));
  const bad = await call('/api/needs', { method: 'PUT', token: tok, body: { energy: 2, social: 0.5, fun: 0.5 } });
  check('PUT /api/needs: out of range is refused', bad.status === 400, String(bad.status));
  const put = await call('/api/needs', { method: 'PUT', token: tok, body: { energy: 0.4, social: 0.5, fun: 0.6 } });
  const got = await call('/api/needs', { token: tok });
  check('PUT then GET: the same needs and a fresh age',
    put.status === 200 && Math.abs(got.body.needs?.energy - 0.4) < 1e-6 && got.body.age_ms >= 0 && got.body.age_ms < 60_000,
    JSON.stringify(got.body));
  const anon = await call('/api/needs');
  check('GET /api/needs needs a session', anon.status === 401, String(anon.status));

  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });
  const seen: CallArgs[] = [];
  setProviderOverride(async (a) => {
    seen.push(a);
    return {
      raw: JSON.stringify({ text: 'ok', emotions: [{ name: 'SLEEPY', sec: 3 }] }),
      toolCalls: [], inTokens: 100, outTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
    };
  });
  try {
    const r = await call('/api/chat', {
      method: 'POST', token: tok,
      body: { lang: 'en', needs: { energy: 0.1, social: 0.9, fun: 0.9 }, messages: [{ role: 'user', content: 'hi' }] },
    });
    const chat = seen.find((a) => a.system.startsWith('You are Tomi'));
    const lastUser = chat?.messages[chat.messages.length - 1]?.content ?? '';
    check('a chat with low energy: the line is in the last user turn, system unchanged',
      r.status === 200 && lastUser.includes('sleepy') && !chat!.system.includes('sleepy'), lastUser.slice(0, 300));
    // the store is written after the reply goes out
    let stored = null as { energy: number } | null;
    for (let i = 0; i < 20 && !(stored && stored.energy < 0.2); i++) {
      stored = await one<{ energy: number }>('SELECT energy FROM companion_needs WHERE user_id = $1', [u.id]);
      if (!(stored && stored.energy < 0.2)) await new Promise((res) => setTimeout(res, 25));
    }
    check('and the chat body updates the stored needs', !!stored && stored.energy < 0.2, JSON.stringify(stored));
    const badChat = await call('/api/chat', {
      method: 'POST', token: tok, body: { lang: 'en', needs: { energy: -1, social: 0, fun: 0 }, messages: [{ role: 'user', content: 'hi' }] },
    });
    check('a chat with malformed needs is refused like any bad field', badChat.status === 400, String(badChat.status));
  } finally {
    setProviderOverride(null);
  }

  const wiped = await call('/api/memory/all', { method: 'DELETE', token: tok });
  const after = await call('/api/needs', { token: tok });
  check('erasing memory erases the needs too', wiped.status === 200 && after.body.needs === null, JSON.stringify(after.body));
}
