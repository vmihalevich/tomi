/**
 * The real backend with a scripted model behind it, for looking at the app without spending
 * anything: no Docker, no .env, no provider key, no network.
 *
 *   npm run dev:stub                       API on :3580, origin http://localhost:5173
 *   PORT=3581 CORS_ORIGINS=http://localhost:5199 npm run dev:stub
 *
 * Prints a sign-in for its one throwaway account. Replies are canned by topic (below) and
 * arrive the way a model streams: a pause, the face, then the words a few characters at a time.
 */
import { writeFileSync } from 'node:fs';
import { startPglite } from './pglite-db.js';

process.env.DOTENV_CONFIG_PATH = 'no-such-file';
process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = 'dev-stub';
process.env.PORT ||= '3580';
process.env.DB_POOL_MAX = '1';
const DB_PORT = Number(process.env.STUB_DB_PORT) || 55434;
process.env.DATABASE_URL = `postgres://postgres:postgres@localhost:${DB_PORT}/postgres`;
for (const k of Object.keys(process.env)) if (/_API_KEY$/.test(k)) delete process.env[k];

await startPglite(DB_PORT);
const { setProviderOverride } = await import('../ai/providers.js');
type CallArgs = import('../ai/providers.js').CallArgs;
type CallResult = import('../ai/providers.js').CallResult;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** pace of the scripted stream; STUB_SLOW=3 stretches every wait */
const SLOW = Number(process.env.STUB_SLOW) || 1;

interface Canned { on: RegExp; tool?: { name: string; args: Record<string, unknown> }; reply: Record<string, unknown> }

const say = (face: string, text: string | null, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ face, text, emotions: [{ name: face, sec: 6 }], next: 'gotit', ...more });

/** First match wins. Enough topics to watch every kind of turn, not a conversation partner. */
const SCRIPT: Canned[] = [
  { on: /погод|weather/i, reply: say('CALM', null, { widget: 'weather' }) },
  { on: /напомни|remind/i, tool: { name: 'reminders_list', args: {} }, reply: say('CONFIDENT', 'Записал. Завтра в девять.') },
  { on: /помнишь|remember/i, tool: { name: 'memory_search', args: { query: 'brother' } }, reply: say('THINKING', 'Нет. Не знаю, как его зовут... Расскажешь?') },
  { on: /уволил|fired|умер|died|бросил/i, reply: say('SAD', 'Блин. Паршиво. Рассказывай, если хочешь.') },
  { on: /спать|пока|bye|bed/i, reply: say('SLEEPY', 'Давай. Спокойной.') },
  { on: /сдал|получилось|passed|got the job/i, reply: say('EXCITED', 'Да ладно! С первого раза? Вот это номер.') },
  { on: /плоск|flat|не прав|wrong/i, reply: say('SKEPTICAL', 'Нет. Корабли за горизонт уходят снизу вверх — сам посмотри.') },
  { on: /почему|объясни|why|explain/i, reply: say('THINKING',
    'Свет дробится о воздух. Синий рассеивается сильнее красного, поэтому он летит отовсюду... а на закате путь длиннее, и остаётся рыжий.') },
  { on: /шутк|анекдот|joke/i, reply: say('SMIRK', 'Купил весы. Теперь мы оба расстроены.') },
  { on: /^(ага|ок|угу|ok|yep)\W*$/i, reply: say('CALM', null) },
  { on: /привет|hi|hello/i, reply: say('HAPPY', 'О, привет. Я тут дождь считал.') },
];
const FALLBACK = [
  say('CURIOUS', 'Хм. А вот это уже интересно.'),
  say('SMIRK', 'Ну да, конечно. Верю.'),
  say('CALM', 'Бывает. Зато теперь знаешь.'),
];
let turn = 0;

setProviderOverride(async (a: CallArgs): Promise<CallResult> => {
  const done = (raw: string, toolCalls: CallResult['toolCalls'] = []): CallResult => ({
    raw, toolCalls, inTokens: Math.round(a.system.length / 4), outTokens: Math.round(raw.length / 3),
    cacheReadTokens: 0, cacheWriteTokens: 0, estimated: true,
  });
  // the extractor and the summariser: nothing learned
  if (!a.onText) {
    return done(a.system.startsWith('You extract') ? '{"facts":[],"working":{}}' : JSON.stringify(say('CALM', 'Думаю о трамваях.')));
  }
  if (process.env.STUB_LOG) writeFileSync(process.env.STUB_LOG, JSON.stringify({ system: a.system, messages: a.messages }, null, 2));
  const user = [...a.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const said = user.replace(/^<turn_context>[\s\S]*?<\/turn_context>\s*/, '');
  const hit = SCRIPT.find((s) => s.on.test(said));
  const answered = a.messages.at(-1)?.role === 'tool';
  await sleep((600 + Math.random() * 500) * SLOW);
  if (hit?.tool && !answered && a.toolChoice !== 'none') {
    return done('', [{ id: `stub-${++turn}`, name: hit.tool.name, args: hit.tool.args, rawArgs: JSON.stringify(hit.tool.args) }]);
  }
  const raw = JSON.stringify(hit?.reply ?? FALLBACK[turn++ % FALLBACK.length]);
  for (let i = 6; i < raw.length; i += 5) {
    a.onText(raw.slice(0, i));
    await sleep(28 * SLOW);
  }
  return done(raw);
});

const { q } = await import('../db/pool.js');
const { signToken } = await import('../auth.js');
const email = 'stub@tomi.local';
const [u] = await q<{ id: number; token_version: number }>(
  `INSERT INTO users (email, pass, unlimited, email_confirmed_at) VALUES ($1, 'x', true, now()) RETURNING id, token_version`, [email]);
await import('../server.js');
console.log(`\nIn the app's console, then reload:\n` +
  `S = JSON.parse(localStorage.tomi_settings_v1 ?? '{}'); Object.assign(S, ${JSON.stringify({
    onboarded: true, toured: true, useBackend: true, backendUrl: `http://localhost:${process.env.PORT}`, authEmail: email,
    authToken: signToken({ id: u.id, email, role: 'user', token_version: u.token_version }),
  })}); localStorage.tomi_settings_v1 = JSON.stringify(S)\n`);
