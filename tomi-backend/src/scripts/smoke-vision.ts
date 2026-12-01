/**
 * Camera frames: the image part in each provider dialect, the `models.vision` gate, the
 * reservation and the transcript that never keeps a frame — part of `npm run smoke`.
 */
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import {
  setProviderOverride, anthropicBody, googleBody, openAiBody, type CallArgs, type ChatMessage,
} from '../ai/providers.js';
import { attachImage } from '../ai/vision.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '47.47.47.47';
// the smallest thing the route's JPEG check accepts
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDA==';

export async function visionSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  // ---- the image part per dialect ----
  const msgs: ChatMessage[] = [
    { role: 'user', content: 'earlier' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'what do you see?' },
  ];
  const withImg = [...msgs];
  attachImage(withImg, { mime: 'image/jpeg', data: JPEG });
  check('vision: the frame rides on the last user message only',
    !withImg[0].image && !!withImg[2].image && !msgs[2].image);
  const base: CallArgs = { provider: 'x', modelId: 'm', system: 'sys', messages: withImg, maxTokens: 100 };

  const an = JSON.stringify(anthropicBody({ ...base, provider: 'anthropic' }));
  check('vision: anthropic gets a base64 image block',
    an.includes('"type":"image"') && an.includes('"media_type":"image/jpeg"') && an.includes(JSON.stringify(JPEG)), an.slice(0, 400));
  const go = JSON.stringify(googleBody({ ...base, provider: 'google' }));
  check('vision: gemini gets inline_data', go.includes('inline_data') && go.includes(JSON.stringify(JPEG)), go.slice(0, 400));
  const oa = JSON.stringify(openAiBody({ ...base, provider: 'openai' }));
  check('vision: openai gets a low-detail image_url',
    oa.includes('image_url') && oa.includes('data:image/jpeg;base64,') && oa.includes('"detail":"low"'), oa.slice(0, 400));
  const plain = JSON.stringify(anthropicBody({ ...base, provider: 'anthropic', messages: msgs }));
  check('vision: without a frame the body has no image at all', !plain.includes('image'));

  // ---- the route ----
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ('vision@test.io','x','summary') RETURNING id`,
  ))!;
  const tok = signToken({ id: u.id, email: 'vision@test.io', role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });

  const before = await q<{ id: number; vision: boolean }>(`SELECT id, vision FROM models WHERE kind = 'chat'`);
  const seen: CallArgs[] = [];
  setProviderOverride(async (a) => {
    seen.push(a);
    return {
      raw: JSON.stringify({ face: 'HAPPY', text: 'I see you', emotions: [{ name: 'HAPPY', sec: 3 }], next: 'nod' }),
      toolCalls: [], inTokens: 100, outTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
    };
  });
  const chat = (image?: string) => {
    seen.length = 0;
    return call('/api/chat', {
      method: 'POST', token: tok,
      body: { lang: 'en', messages: [{ role: 'user', content: 'look at me' }], ...(image ? { image } : {}) },
    });
  };
  const lastReserve = async () =>
    Number((await one<{ r: string }>(
      `SELECT reserved_micros AS r FROM usage_events WHERE user_id = $1 AND kind = 'chat' ORDER BY id DESC LIMIT 1`, [u.id],
    ))?.r ?? 0);
  const sentImage = () => {
    const main = seen.find((a) => a.system.startsWith('You are Tomi'));
    return !!main?.messages.some((m) => m.image);
  };

  try {
    await q(`UPDATE models SET vision = false WHERE kind = 'chat'`);
    const blind = await chat(JPEG);
    check('vision: a model without the flag never gets the frame, and says so',
      blind.status === 200 && blind.body.vision === false && !sentImage(), JSON.stringify(blind.body).slice(0, 300));

    await q(`UPDATE models SET vision = true WHERE kind = 'chat'`);
    const noImg = await chat();
    const r0 = await lastReserve();
    check('vision: no frame, no vision key in the reply', noImg.status === 200 && !('vision' in noImg.body));
    const seeing = await chat(JPEG);
    const r1 = await lastReserve();
    const main = seen.find((a) => a.system.startsWith('You are Tomi'));
    const turn = main?.messages[main.messages.length - 1];
    check('vision: a seeing model gets the frame on the current turn',
      seeing.status === 200 && seeing.body.vision === true && turn?.image?.data === JPEG, JSON.stringify(seeing.body).slice(0, 300));
    check('vision: the camera line rides in the turn context, not in system',
      !!turn?.content.includes('camera') && !main!.system.toLowerCase().includes('camera frame'), turn?.content.slice(0, 300));
    check('vision: the reservation covers the frame', r1 > r0, `${r0} -> ${r1}`);

    const kept = await q<{ content: string }>(
      `SELECT m.content FROM messages m JOIN sessions s ON s.id = m.session_id WHERE s.user_id = $1`, [u.id],
    );
    check('vision: the transcript keeps text only', kept.length > 0 && kept.every((m) => !m.content.includes('/9j/')),
      JSON.stringify(kept).slice(0, 300));

    const notJpeg = await chat('iVBORw0KGgoAAAANSUhEUg==');
    check('vision: anything but a base64 JPEG is refused', notJpeg.status === 400, String(notJpeg.status));
    const huge = await chat('/9j/' + 'A'.repeat(200_001));
    check('vision: an oversized frame is refused', huge.status === 400 || huge.status === 413, String(huge.status));
  } finally {
    setProviderOverride(null);
    for (const m of before) await q('UPDATE models SET vision = $2 WHERE id = $1', [m.id, m.vision]);
  }
}
