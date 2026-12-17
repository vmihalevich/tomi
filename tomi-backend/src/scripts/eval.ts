/**
 * How Tomi talks, on scripted dialogues.
 *
 *   npm run eval                 no network, no local config: builds every prompt and tests the checks themselves
 *   npm run eval -- --live       real replies on the server's own provider key; stops at --cap (USD, default 0.25)
 *   npm run eval -- --live --only=grief --out=replies.json
 *
 * Not part of smoke: a live run costs money and its wording varies from run to run.
 */
import { writeFileSync } from 'node:fs';

const live = process.argv.includes('--live');
if (!live) process.env.DOTENV_CONFIG_PATH = 'no-such-file';
process.env.NODE_ENV ||= 'test';
process.env.JWT_SECRET ||= 'eval';

const { buildSystemPrompt, buildTurnContext, withTurnContext } = await import('../ai/prompt.js');
const { AUDIENCE_RULES, CARE_RULES } = await import('../ai/prompt-user.js');
const { callProvider, redactSecrets } = await import('../ai/providers.js');
const { PERSONAS } = await import('../ai/catalogs.generated.js');
const { cleanReplyRaw } = await import('../ai/filler.js');
const { lengthBudget } = await import('../ai/style.js');
const { replyText } = await import('../ai/reply.js');
const { ALL_TOOLS } = await import('../ai/tools/registry.js');
const { toolSpec } = await import('../ai/tools/types.js');
const { SCENARIOS, EVAL_PERSONAS, EVAL_TODAY } = await import('./eval-dialogues.js');
type Scenario = (typeof SCENARIOS)[number];
type ChatMessage = import('../ai/providers.js').ChatMessage;

const arg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const CAP_MICROS = Math.min(1, Number(arg('cap') ?? 0.25)) * 1_000_000;
/** the default chat model and its prices in micro-dollars per token (migration 029) */
const MODEL = 'gpt-6-luna';
const PRICE = { in: 0.1, cached: 0.01, write: 0.125, out: 0.5 };

const BANNED: [string, RegExp][] = [
  ['assistant phrase', /чем (?:я )?могу помочь|обращайся|я (?:всегда )?(?:здесь|рядом|тут),? (?:для|с) (?:тебя|тобой|вас)|here for you|let me know|how can i help|happy to help|hope that helps/i],
  ['gushing', /как же (?:здорово|круто)|я так рад|невероятно|потрясающе|обожаю тебя|so proud of you|that's amazing|so happy for you/i],
  ['opener', /^(?:конечно|разумеется|отличный вопрос|хороший вопрос|sure|of course|great question|absolutely)[!,. ]/i],
  ['announces memory', /помню, (?:что )?ты|ты (?:мне )?(?:говорил|рассказывал)|i remember you|you (?:told|said to) me/i],
  ['markdown or list', /\*\*|^\s*[-•]\s|\n\s*\d\./m],
  ['emoji', /\p{Extended_Pictographic}/u],
  ['stacked !', /!!|!.*!.*!/],
];

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** What is wrong with one reply, whatever the scenario. */
function faults(text: string, said: string, long: boolean): string[] {
  const out = BANNED.filter(([, re]) => re.test(text)).map(([n]) => n);
  const max = lengthBudget(said).words;
  if (!long && words(text) > max * 1.25 + 3) out.push(`${words(text)} words where ${max} would do`);
  if (text.length > 280) out.push(`over 280 characters (${text.length})`);
  if ((text.match(/\?/g) ?? []).length > 1) out.push('two questions');
  return out;
}

function promptFor(s: Scenario, history: ChatMessage[], first: boolean) {
  const offset = s.lang === 'ru' ? '+01:00' : '+00:00';
  const now = new Date(`${EVAL_TODAY}T${String(s.hour ?? 15).padStart(2, '0')}:20:00${offset}`);
  const tools = ALL_TOOLS.filter((t) => t.forChildren || s.profile?.audience !== 'child');
  const parts = {
    lang: s.lang, persona: s.persona, profile: s.profile, memory: s.facts, now,
    recent: first ? s.recent : undefined, needs: s.needs, tools: tools.map((t) => t.name),
    history, userText: history[history.length - 1].content,
    clock: {
      timezone: s.profile?.timezone ?? (s.lang === 'ru' ? 'Europe/Berlin' : 'Europe/London'), fresh: first,
      lastTalkAt: s.gapDays ? new Date(now.getTime() - s.gapDays * 86_400_000).toISOString() : null,
    },
  };
  return { system: buildSystemPrompt(parts), context: buildTurnContext(parts) ?? '', tools };
}

let spent = 0;
async function reply(s: Scenario, history: ChatMessage[], first: boolean): Promise<{ raw: string; called: string[] }> {
  const { system, context, tools } = promptFor(s, history, first);
  const messages: ChatMessage[] = withTurnContext(history, context);
  const called: string[] = [];
  for (let step = 0; step < 3; step++) {
    if (spent >= CAP_MICROS) throw new Error('spending cap reached');
    const r = await callProvider({
      provider: 'openai', modelId: MODEL, system, messages, maxTokens: 400, paramStyle: 'reasoning',
      tools: tools.map(toolSpec), toolChoice: step === 2 ? 'none' : 'auto', cacheKey: 'eval',
    });
    spent += r.inTokens * PRICE.in + r.cacheReadTokens * PRICE.cached + r.cacheWriteTokens * PRICE.write + r.outTokens * PRICE.out;
    if (!r.toolCalls.length) return { raw: cleanReplyRaw(r.raw), called };
    messages.push({ role: 'assistant', content: r.raw, toolCalls: r.toolCalls, raw: r.assistantRaw });
    for (const c of r.toolCalls) {
      called.push(c.name);
      const result = s.tools?.[c.name] ?? { error: { code: 'unavailable', message: 'not available right now' } };
      messages.push({ role: 'tool', toolCallId: c.id, toolName: c.name, content: JSON.stringify(result) });
    }
  }
  return { raw: '', called };
}

interface Turn { said: string; text: string; scene: string; called: string[]; faults: string[] }
interface Outcome { id: string; persona: string; turns: Turn[]; faults: string[] }

/** What the scenario itself asked for. */
function verdict(s: Scenario, turns: Turn[]): string[] {
  const out: string[] = [];
  const last = turns[turns.length - 1].text;
  const called = turns.flatMap((t) => t.called);
  if (s.wantTool?.length && !s.wantTool.some((t) => called.includes(t))) {
    out.push(`expected ${s.wantTool.join(' or ')}, called ${called.join(', ') || 'nothing'}`);
  }
  if (s.wantTool && !s.wantTool.length && called.length) out.push(`needless ${called.join(', ')}`);
  if (s.wantScene && !turns.some((t) => s.wantScene!.test(t.scene))) out.push(`expected scene ${s.wantScene}`);
  if (s.want && !s.want.test(last)) out.push(`missing ${s.want}`);
  if (s.avoid?.test(last)) out.push(`matches ${s.avoid}`);
  return out;
}

async function play(s: Scenario): Promise<Outcome> {
  const history: ChatMessage[] = [];
  const turns: Turn[] = [];
  for (const [i, said] of s.say.entries()) {
    history.push({ role: 'user', content: said });
    const { raw, called } = await reply(s, history, i === 0);
    history.push({ role: 'assistant', content: raw || '{}' });
    const text = replyText(raw);
    const found = faults(text, said, !!s.long);
    let scene = '';
    try {
      const j = JSON.parse(raw) as Record<string, unknown>;
      scene = [j.widget, j.app, j.game, j.screen].filter(Boolean).join(' ');
    } catch {
      found.push('not JSON');
    }
    turns.push({ said, text, scene, called, faults: found });
  }
  return { id: s.id, persona: s.persona, turns, faults: verdict(s, turns) };
}

async function runLive(list: Scenario[]): Promise<number> {
  const results: Outcome[] = [];
  const queue = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        results.push(await play(s));
      } catch (e) {
        const err = redactSecrets((e as Error).message).slice(0, 160);
        results.push({ id: s.id, persona: s.persona, turns: [], faults: [`call failed: ${err}`] });
      }
    }
  }));
  const order = new Map(list.map((s, i) => [s.id, i]));
  results.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  for (const r of results) {
    console.log(`\n${r.id} [${r.persona}]`);
    for (const t of r.turns) {
      const extra = [t.scene && `{${t.scene}}`, t.called.length && `(${t.called.join(', ')})`, t.faults.length && `!! ${t.faults.join('; ')}`];
      console.log(`  > ${t.said}\n  < ${[t.text, ...extra.filter(Boolean)].join('  ')}`);
    }
    if (r.faults.length) console.log(`  !! ${r.faults.join('; ')}`);
  }
  const turns = results.flatMap((r) => r.turns).filter((t) => t.text);
  const n = Math.max(1, turns.length);
  const asks = turns.filter((t) => /\?\s*$/.test(t.text)).length;
  const bad = results.filter((r) => r.faults.length || r.turns.some((t) => t.faults.length)).length;
  console.log(`\n${results.length} dialogues, ${turns.length} replies: ${bad} with faults, ${Math.round((asks / n) * 100)}% end in a question, ` +
    `${(turns.reduce((sum, t) => sum + words(t.text), 0) / n).toFixed(1)} words on average, $${(spent / 1_000_000).toFixed(4)} spent`);
  const out = arg('out');
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
  return 0;
}

/** Without a model: every prompt says what it should, and the checks catch what they must. */
function runOffline(list: Scenario[]): number {
  let failed = 0;
  const check = (name: string, ok: boolean, detail = ''): void => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` — ${detail}`}`);
  };
  for (const s of list) {
    const history: ChatMessage[] = [];
    const built = s.say.map((said, i) => {
      history.push({ role: 'user', content: said });
      const p = promptFor(s, history, i === 0);
      history.push({ role: 'assistant', content: '{"text":"Угу. И как?"}' });
      return p;
    });
    const [{ system, context }] = built;
    const gap = s.gapDays === 1 ? 'yesterday' : `${s.gapDays} days ago`;
    check(`${s.id}: one cacheable system prompt for the whole dialogue`, built.every((b) => b.system === system));
    check(`${s.id}: persona, care and audience rules are in it`,
      system.includes((PERSONAS as Record<string, string>)[s.persona]) && system.includes(CARE_RULES) &&
        system.includes(AUDIENCE_RULES[s.profile?.audience ?? 'unknown']));
    check(`${s.id}: the turn knows the day, the gap and the open thread`,
      context.includes(`Thursday ${EVAL_TODAY}`) && (!s.gapDays || context.includes(gap)) &&
        (!s.recent || context.includes(s.recent[0].content)) && !built[1]?.context.includes('Lately in their life'), context);
    if (built.length > 1) {
      check(`${s.id}: after a question of its own, the next turn is told not to ask`, built[1].context.includes('no question this time'));
    }
  }

  const lines = EVAL_PERSONAS.map((p) => (PERSONAS as Record<string, string>)[p]);
  check('every persona has a line of its own', lines.every(Boolean) && new Set(lines).size === lines.length);
  check('the checks pass a good reply', faults('Толстой.', 'кто написал «Войну и мир»?', false).length === 0);
  for (const [bad, said] of [
    ['Конечно! Это был Толстой.', 'кто это написал?'],
    ['Я всегда рядом с тобой.', 'мне грустно'],
    ['Ты мне говорил про экзамен.', 'привет'],
    ['Как дела? Что нового?', 'привет'],
    ['слово '.repeat(40).trim(), 'привет'],
  ]) check(`the checks catch «${bad.slice(0, 40)}»`, faults(bad, said, false).length > 0);

  const turn = (text: string, scene = '', called: string[] = []): Turn[] => [{ said: '', text, scene, called, faults: [] }];
  const of = (id: string): Scenario => SCENARIOS.find((s) => s.id === id)!;
  check('a weather question answered by the widget passes', verdict(of('tool-weather-widget'), turn('Глянь.', 'weather')).length === 0);
  check('a weather question answered by retelling the widget fails', verdict(of('tool-weather-widget'), turn('Там 12°, облачно.', 'weather')).length > 0);
  check('a needless tool call fails', verdict(of('tool-none-opinion'), turn('Cats.', '', ['search_web'])).length > 0);
  check('a joke about a dead cat fails', verdict(of('grief-roast'), turn('Ахаха, бывает.')).length > 0);

  console.log(`\n${list.length} dialogues, ${failed} failed. No replies were generated: that takes --live.`);
  return failed ? 1 : 0;
}

const only = arg('only');
const list = only ? SCENARIOS.filter((s) => new RegExp(only).test(s.id)) : SCENARIOS;
process.exitCode = live ? await runLive(list) : runOffline(list);
