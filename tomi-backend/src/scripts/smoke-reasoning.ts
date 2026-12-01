/**
 * `models.reasoning_floor` per provider — part of `npm run smoke`.
 *
 * The allowed-values table is held against the body builders it describes, then the admin
 * routes are driven: a valid floor lands, an invalid one is refused with a 400, empty clears.
 */
import {
  REASONING_FLOORS, reasoningFloorAllowed, reasoningVocab, anthropicBody, googleBody, openAiBody, type CallArgs,
} from '../ai/providers.js';
import { PROVIDERS } from '../ai/registry.js';
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '77.77.77.77';
const json = (v: unknown) => JSON.stringify(v);

/** Where a floor ends up in the request this provider is sent, or undefined when nowhere. */
function landed(provider: string, floor: string): unknown {
  const a: CallArgs = {
    provider, modelId: provider === 'google' ? 'gemini-3-flash-preview' : 'm', system: 'S', maxTokens: 400,
    messages: [{ role: 'user', content: 'hi' }], paramStyle: 'reasoning', reasoning: floor,
  };
  const dialect = PROVIDERS[provider]?.chatDialect;
  if (dialect === 'anthropic') {
    const b = anthropicBody(a) as any;
    return b.output_config?.effort ?? (b.thinking ? b.thinking.type : undefined);
  }
  if (dialect === 'google') {
    const t = (googleBody(a) as any).generationConfig.thinkingConfig;
    return t?.thinkingLevel ?? (t?.thinkingBudget !== undefined ? String(t.thinkingBudget) : undefined);
  }
  const b = openAiBody(a) as any;
  return provider === 'openrouter' ? b.reasoning?.effort : b.reasoning_effort;
}

export async function reasoningSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  // ---- the table describes the builders, not a wish list ----
  const chatProviders = Object.entries(PROVIDERS).filter(([, p]) => p.chatDialect).map(([id]) => id).sort();
  check('every provider with a chat dialect has a reasoning vocabulary, and only those',
    json(Object.keys(REASONING_FLOORS).sort()) === json(chatProviders), json(Object.keys(REASONING_FLOORS)));

  const misplaced: string[] = [];
  for (const [provider, v] of Object.entries(REASONING_FLOORS)) {
    const samples = [...v.words, ...(v.budgetMax !== undefined ? ['0', '128', String(v.budgetMax)] : [])];
    for (const floor of samples) {
      const got = landed(provider, floor);
      if (floor === 'omit' ? got !== undefined : got !== floor) misplaced.push(`${provider}:${floor}→${String(got)}`);
    }
  }
  check('each allowed floor reaches its provider verbatim in the reasoning field; omit sends none',
    misplaced.length === 0, misplaced.join(' '));

  check('the validator: empty passes everywhere, a foreign word or a budget out of range does not',
    reasoningFloorAllowed('groq', null) && reasoningFloorAllowed('anthropic', '') &&
      reasoningFloorAllowed('anthropic', 'between_tools') && reasoningFloorAllowed('google', '24576') &&
      !reasoningFloorAllowed('anthropic', 'none') && !reasoningFloorAllowed('openai', 'between_tools') &&
      !reasoningFloorAllowed('openai', '128') && !reasoningFloorAllowed('deepseek', 'medium') &&
      !reasoningFloorAllowed('xai', 'none') && !reasoningFloorAllowed('xai', 'max') &&
      !reasoningFloorAllowed('google', '32769') &&
      !reasoningFloorAllowed('google', '0128') && !reasoningFloorAllowed('groq', 'omit'));

  // ---- Gemini: one knob per generation ----
  check('Gemini 2.5 takes budgets only, within its model\'s range; 2.5 Pro cannot go below 128',
    reasoningFloorAllowed('google', '128', 'gemini-2.5-pro') && !reasoningFloorAllowed('google', '0', 'gemini-2.5-pro') &&
      reasoningFloorAllowed('google', '32768', 'gemini-2.5-pro') && !reasoningFloorAllowed('google', 'low', 'gemini-2.5-pro') &&
      reasoningFloorAllowed('google', '0', 'gemini-2.5-flash') && !reasoningFloorAllowed('google', '32768', 'gemini-2.5-flash') &&
      reasoningFloorAllowed('google', '24576', 'models/gemini-2.5-flash-lite') &&
      !reasoningFloorAllowed('google', 'minimal', 'gemini-2.5-flash'));
  check('Gemini 3 and later take levels only; an unknown Gemini id keeps both',
    reasoningFloorAllowed('google', 'minimal', 'gemini-3-flash-preview') &&
      reasoningFloorAllowed('google', 'low', 'gemini-4-argon') && !reasoningFloorAllowed('google', '128', 'gemini-4-argon') &&
      !reasoningFloorAllowed('google', '0', 'gemini-3.5-flash') &&
      reasoningFloorAllowed('google', 'low', 'gemini-exp') && reasoningFloorAllowed('google', '128', 'gemini-exp'));

  // ---- the default "off" exists only where the provider has a 'none' ----
  const off = (provider: string, reasoning?: string) => openAiBody({
    provider, modelId: 'm', system: 'S', maxTokens: 400, messages: [{ role: 'user', content: 'hi' }],
    paramStyle: 'reasoning', reasoning,
  }) as any;
  const xaiOff = off('xai');
  check('xAI reasoning rows send no effort by default — it has no "none"',
    !('reasoning_effort' in xaiOff) && xaiOff.max_completion_tokens === 400, json(xaiOff));
  const dsClassic = openAiBody({
    provider: 'deepseek', modelId: 'deepseek-flash', system: 'S', maxTokens: 400, messages: [{ role: 'user', content: 'hi' }],
  }) as any;
  check('DeepSeek thinks unless told not to, so "none" goes out on every row, classic budget kept',
    off('deepseek').reasoning_effort === 'none' && dsClassic.reasoning_effort === 'none' && dsClassic.max_tokens === 400 &&
      off('deepseek', 'low').reasoning_effort === 'low' && !('reasoning_effort' in off('deepseek', 'omit')),
    json(dsClassic));
  check('while OpenAI still gets "none", and an explicit floor still goes out',
    off('openai').reasoning_effort === 'none' && off('xai', 'low').reasoning_effort === 'low' &&
      !('reasoning_effort' in off('openrouter')));

  // ---- OpenRouter narrows to the upstream vendor's words ----
  check('OpenRouter → Anthropic: effort words pass, between_tools and minimal do not, none is its off',
    reasoningFloorAllowed('openrouter', 'low', 'anthropic/claude-sonnet-5') &&
      reasoningFloorAllowed('openrouter', 'none', 'anthropic/claude-sonnet-5') &&
      !reasoningFloorAllowed('openrouter', 'between_tools', 'anthropic/claude-sonnet-5') &&
      !reasoningFloorAllowed('openrouter', 'minimal', 'anthropic/claude-sonnet-5'));
  check('OpenRouter → xAI (slug x-ai) and DeepSeek narrow too; budgets never travel through it',
    !reasoningFloorAllowed('openrouter', 'minimal', 'x-ai/grok-4.7') &&
      reasoningFloorAllowed('openrouter', 'medium', 'x-ai/grok-4.7') &&
      reasoningFloorAllowed('openrouter', 'low', 'deepseek/deepseek-v4-pro') &&
      !reasoningFloorAllowed('openrouter', 'medium', 'deepseek/deepseek-v4-pro') &&
      !reasoningFloorAllowed('openrouter', '128', 'google/gemini-2.5-pro') &&
      reasoningFloorAllowed('openrouter', 'minimal', 'openai/gpt-5.6-luna') &&
      reasoningFloorAllowed('openrouter', 'xhigh', 'anthropic/claude-sonnet-5'));
  check('an unknown OpenRouter vendor falls back to the OpenRouter set',
    json(reasoningVocab('openrouter', 'z-ai/glm-4.6')) === json(REASONING_FLOORS.openrouter) &&
      reasoningFloorAllowed('openrouter', 'minimal', '~moonshotai/kimi-k2'));

  // ---- the admin routes ----
  const admin = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, unlimited, role) VALUES ('reasoning-admin@test.io','x',true,'admin') RETURNING id`,
  ))!;
  const tok = signToken({ id: admin.id, email: 'reasoning-admin@test.io', role: 'admin', token_version: 0 });
  const add = (body: Record<string, unknown>) => call('/api/admin/models', {
    method: 'POST', token: tok,
    body: { kind: 'chat', label: 'Floor test', price_in_micros_per_mtok: 0, price_out_micros_per_mtok: 0, ...body },
  });
  const patch = (id: number, body: Record<string, unknown>) =>
    call(`/api/admin/models/${id}`, { method: 'PATCH', token: tok, body });
  const floorOf = async (id: number) =>
    (await one<{ f: string | null }>('SELECT reasoning_floor AS f FROM models WHERE id = $1', [id]))?.f;

  const reg = await call('/api/admin/providers', { token: tok });
  const regAnthropic = reg.body?.providers?.find((p: { id: string }) => p.id === 'anthropic');
  const regGroq = reg.body?.providers?.find((p: { id: string }) => p.id === 'groq');
  check('the panel is handed each provider\'s vocabulary, and null where there is none',
    json(regAnthropic?.reasoningFloors) === json(REASONING_FLOORS.anthropic) && regGroq?.reasoningFloors === null,
    json(regAnthropic));

  const okAdd = await add({ provider: 'anthropic', model_id: 'floor-test-anthropic', reasoning_floor: 'between_tools' });
  const anId = Number(okAdd.body?.id);
  check('a floor from the provider\'s set is accepted on create and stored',
    okAdd.status === 200 && (await floorOf(anId)) === 'between_tools', `${okAdd.status} ${json(okAdd.body)}`);

  const badAdd = await add({ provider: 'anthropic', model_id: 'floor-test-anthropic-2', reasoning_floor: 'none' });
  const badRow = await one('SELECT 1 FROM models WHERE model_id = $1', ['floor-test-anthropic-2']);
  check('a floor outside the provider\'s set is refused on create with a 400 that names the set',
    badAdd.status === 400 && /Anthropic/.test(badAdd.body?.error) && /between_tools/.test(badAdd.body?.error) && !badRow,
    `${badAdd.status} ${json(badAdd.body)}`);

  const dsAdd = await add({ provider: 'deepseek', model_id: 'floor-test-deepseek', reasoning_floor: 'medium' });
  check('an effort word the provider only remaps, never stores, is refused',
    dsAdd.status === 400 && /DeepSeek/.test(dsAdd.body?.error), `${dsAdd.status} ${json(dsAdd.body)}`);

  const proAdd = await add({ provider: 'google', model_id: 'gemini-2.5-pro-floor-test', reasoning_floor: '0' });
  check('a budget below the model\'s minimum is refused, and the message names the range',
    proAdd.status === 400 && /128–32768/.test(proAdd.body?.error), `${proAdd.status} ${json(proAdd.body)}`);

  const sttAdd = await add({
    provider: 'groq', kind: 'stt', unit: 'second', model_id: 'floor-test-stt',
    base_url: 'https://api.groq.com/openai/v1', reasoning_floor: 'low',
  });
  check('a floor on a non-chat row is refused', sttAdd.status === 400 && /chat/.test(sttAdd.body?.error),
    `${sttAdd.status} ${json(sttAdd.body)}`);

  const gAdd = await add({ provider: 'google', model_id: 'floor-test-gemini', reasoning_floor: '' });
  const gId = Number(gAdd.body?.id);
  check('an empty floor on create stores NULL', gAdd.status === 200 && (await floorOf(gId)) === null,
    `${gAdd.status} ${json(gAdd.body)}`);

  const gBudget = await patch(gId, { reasoning_floor: '128' });
  check('a Gemini thinking budget is accepted on update', gBudget.status === 200 && (await floorOf(gId)) === '128',
    `${gBudget.status} ${json(gBudget.body)}`);

  const gOver = await patch(gId, { reasoning_floor: '99999', label: 'should not land' });
  const gLabel = (await one<{ label: string }>('SELECT label FROM models WHERE id = $1', [gId]))?.label;
  check('an invalid floor on update is a 400 and nothing in that patch is written',
    gOver.status === 400 && /0–32768/.test(gOver.body?.error) && (await floorOf(gId)) === '128' && gLabel === 'Floor test',
    `${gOver.status} ${json(gOver.body)} ${gLabel}`);

  const anBad = await patch(anId, { reasoning_floor: 'minimal' });
  check('a word another dialect knows is still refused for this one',
    anBad.status === 400 && (await floorOf(anId)) === 'between_tools', `${anBad.status} ${json(anBad.body)}`);

  const clearNull = await patch(anId, { reasoning_floor: null });
  check('null clears the floor back to the dialect\'s off', clearNull.status === 200 && (await floorOf(anId)) === null,
    `${clearNull.status} ${json(clearNull.body)}`);

  const clearEmpty = await patch(gId, { reasoning_floor: '' });
  check('an empty string clears it too', clearEmpty.status === 200 && (await floorOf(gId)) === null,
    `${clearEmpty.status} ${json(clearEmpty.body)}`);

  const orAdd = await add({ provider: 'openrouter', model_id: 'anthropic/floor-test-or', reasoning_floor: 'between_tools' });
  check('an OpenRouter row is refused a word its upstream vendor does not take through it',
    orAdd.status === 400 && /OpenRouter/.test(orAdd.body?.error), `${orAdd.status} ${json(orAdd.body)}`);
  const orOk = await add({ provider: 'openrouter', model_id: 'anthropic/floor-test-or', reasoning_floor: 'low' });
  const orId = Number(orOk.body?.id);
  check('and accepted one it does', orOk.status === 200 && (await floorOf(orId)) === 'low', `${orOk.status} ${json(orOk.body)}`);

  // a value that predates validation, written straight to the table
  await q(`UPDATE models SET reasoning_floor = 'none' WHERE id = $1`, [anId]);
  const listed = await call('/api/admin/models', { token: tok });
  const byId = (id: number) => listed.body?.find((r: { id: number }) => Number(r.id) === id);
  check('GET /models marks a stored floor its provider does not take, and only that row',
    /Anthropic/.test(byId(anId)?.reasoning_floor_problem ?? '') && byId(orId)?.reasoning_floor_problem === null &&
      listed.body.filter((r: { reasoning_floor_problem: unknown }) => r.reasoning_floor_problem).length === 1,
    json(byId(anId)));
  check('and hands each chat row its own vocabulary, upstream-narrowed for OpenRouter',
    json(byId(orId)?.reasoning_vocab) === json(reasoningVocab('openrouter', 'anthropic/floor-test-or')) &&
      !byId(orId)?.reasoning_vocab?.words.includes('minimal'),
    json(byId(orId)?.reasoning_vocab));
  await patch(anId, { reasoning_floor: null });

  const ghost = await patch(999999, { reasoning_floor: 'low' });
  check('a floor for a model that does not exist is a 404', ghost.status === 404, String(ghost.status));

  await q(`DELETE FROM models WHERE model_id LIKE 'floor-test-%' OR model_id LIKE '%/floor-test-%' OR model_id LIKE '%-floor-test'`);
  await q('DELETE FROM users WHERE id = $1', [admin.id]);
}
