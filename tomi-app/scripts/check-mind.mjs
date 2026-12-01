/**
 * The local affect model and the history window, checked headlessly: `npm run check:mind`.
 *
 * Both are pure: the mind is ticked on a simulated clock at the runtime's 200 ms rate, the
 * window is fed synthetic conversations. No DOM, no network.
 */
import {
  createMind, feel, think, intent, feeling, reconcile, combine, MIND, MIND_STATES,
} from '../src/behaviour/mind-model.ts';
import { toneOf } from '../src/behaviour/appraise.ts';
import { classifyTurn } from '../src/behaviour/waiting-model.ts';
import { pickMember, seeded } from '../src/behaviour/emotion-flow.ts';
import { metaOf } from '../src/face/emotion-families.ts';
import { windowStart, limitsFrom, DEFAULT_LIMITS } from '../src/ai/history-window.ts';

let fails = 0;
let checks = 0;
const check = (name, ok, detail) => {
  checks++;
  if (ok) console.log(`  ok  ${name}`);
  else {
    fails++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  }
};

const TICK = 200;
const base = (over = {}) => ({
  hour: 14, idleMs: 0, speaking: false, level: 0, presence: 'unknown', busy: false, unansweredMs: 0, focused: true, ...over,
});

/** Tick from `t0` for `ms`; `p(t)` gives the percept. Returns the state changes as [t, state]. */
function run(m, t0, ms, p) {
  const changes = [];
  for (let t = t0; t <= t0 + ms; t += TICK) {
    if (think(m, p(t), t)) changes.push([t, m.state]);
  }
  return changes;
}
const states = (changes) => changes.map(([, s]) => s);

// ---------------------------------------------------------------- the mind
console.log('mind');
{
  const m = createMind(0);
  const ch = run(m, 0, 60_000, () => base());
  check('nothing happening: stays calm', ch.length === 0 && m.state === 'calm', states(ch));
}
{
  const m = createMind(0);
  run(m, 0, 2000, () => base());
  const ch = run(m, 2200, 3000, (t) => base({ busy: t < 4000 }));
  check('the model being asked is thinking at once, and thinking ends with the reply',
    ch[0]?.[1] === 'thinking' && ch[0][0] === 2200 && ch[1]?.[1] === 'calm' && ch[1][0] <= 4200, ch);
}
{
  const m = createMind(0);
  feel(m, { type: 'tone', tone: 'praise' });
  const ch = run(m, 0, 180_000, (t) => base({ busy: t < 1500, idleMs: 0 }));
  const seq = states(ch);
  check('praise: thinking through the wait, then a shy look, settling back to calm',
    seq[0] === 'thinking' && seq[1] === 'shy' && seq[seq.length - 1] === 'calm', seq);
}
{
  const m = createMind(0);
  feel(m, { type: 'tone', tone: 'rude' });
  run(m, 0, 400, () => base());
  const it0 = intent(m, 400);
  const it1 = intent(m, 400 + MIND.decayStepMs * 1.2);
  check('rudeness hurts: a sad-family state at full strength', m.state === 'hurt' && it0.family === 'sadness' && it0.intensity === 3,
    { state: m.state, it0 });
  check('…and the face fades with time in the state', it1.intensity < it0.intensity, [it0.intensity, it1.intensity]);
  const before = m.drives.hurt;
  feel(m, { type: 'tone', tone: 'praise' });
  check('a kind word afterwards soothes the hurt', m.drives.hurt < before * 0.6, [before, m.drives.hurt]);
}
{
  // talking in bursts with short pauses: the look stays attentive instead of blinking
  const m = createMind(0);
  const ch = run(m, 0, 20_000, (t) => base({ speaking: Math.floor(t / 400) % 2 === 0 }));
  check('no flip-flop: speech in bursts is one attentive stretch', ch.length === 1 && ch[0][1] === 'attentive', states(ch));
}
{
  const m = createMind(0);
  // two near-equal feelings: the one in place keeps the face (inertia) instead of trading back and forth
  feel(m, { type: 'tone', tone: 'glad' });
  feel(m, { type: 'tone', tone: 'sad' });
  const ch = run(m, 0, 30_000, () => base());
  check('near-equal states do not trade places', ch.length <= 2, states(ch));
}
{
  const m = createMind(0);
  run(m, 0, 1000, () => base());
  const loud = (t, at) => base({ level: t >= at && t < at + 200 ? 0.9 : 0.05 });
  const a = run(m, 1200, 3000, (t) => loud(t, 1400));
  check('a sudden loud sound startles', states(a).includes('startled'), states(a));
  const b = run(m, 4400, 2000, (t) => loud(t, 4600));
  check('a second bang inside the cooldown does not', !states(b).includes('startled'), states(b));
  const c = run(m, 14_000, 2000, (t) => loud(t, 14_200));
  check('after the cooldown it does again', states(c).includes('startled'), states(c));
  const steady = createMind(0);
  const d = run(steady, 0, 5000, (t) => base({ level: t < 200 ? 0 : 0.9 }));
  check('a steady loud room is not a startle', !states(d).includes('startled'), states(d));
}
{
  const m = createMind(0);
  feel(m, { type: 'tone', tone: 'rude' });
  run(m, 0, 1000, () => base());
  const ch = run(m, 1200, 1000, (t) => base({ level: t >= 1400 && t < 1600 ? 0.95 : 0.02 }));
  check('a startle cuts a held state short (urgent)', m.state === 'startled' || states(ch).includes('startled'), states(ch));
}
{
  const m = createMind(0);
  const ch = run(m, 0, 150_000, (t) => base({ unansweredMs: t }));
  check('a question left unanswered for a while: lonely', states(ch).includes('lonely'), states(ch));
  const away = createMind(0);
  const ch2 = run(away, 0, 150_000, (t) => base({ unansweredMs: t, focused: false }));
  check('…but not when the person is plainly elsewhere', !states(ch2).includes('lonely'), states(ch2));
  const long = createMind(0);
  const all = run(long, 0, 400_000, (t) => base({ unansweredMs: t }));
  const gaps = [];
  for (let i = 1; i < all.length; i++) if (all[i][1] === 'lonely') gaps.push(all[i][0] - all[i - 1][0]);
  check('loneliness tires, and comes back only after its cooldown', all.length >= 2 && gaps.every((g) => g >= 120_000), all);
}
{
  const night = createMind(0);
  const ch = run(night, 0, 600_000, (t) => base({ hour: 1, idleMs: t }));
  check('alone at night: sleepy', states(ch).includes('sleepy') && !states(ch).includes('bored'), states(ch));
  const day = createMind(0);
  const ch2 = run(day, 0, 900_000, (t) => base({ hour: 15, idleMs: t }));
  check('alone by day for long: bored, not sleepy', states(ch2).includes('bored') && !states(ch2).includes('sleepy'), states(ch2));
}
{
  const m = createMind(0);
  feel(m, { type: 'approach' });
  const ch = run(m, 0, 3000, () => base({ presence: 'near' }));
  check('a face leaning in: attentive', states(ch)[0] === 'attentive', states(ch));
}
{
  const a = createMind(0);
  const b = createMind(0);
  const script = (t) => base({ busy: t > 5000 && t < 7000, speaking: t > 2000 && t < 4000, level: t === 9000 ? 0.9 : 0 });
  feel(a, { type: 'tone', tone: 'glad' });
  feel(b, { type: 'tone', tone: 'glad' });
  check('deterministic: the same inputs give the same states', JSON.stringify(run(a, 0, 20_000, script)) === JSON.stringify(run(b, 0, 20_000, script)));
}
{
  // every state's intent resolves to a real face through the catalogue, at every intensity it can reach
  const r = seeded(7);
  const bad = [];
  for (const s of MIND_STATES) {
    const m = createMind(0);
    m.state = s;
    for (const peak of [0.3, 0.6, 1]) {
      m.peak = peak;
      const it = intent(m, 0);
      const name = pickMember(it.family, { maxI: it.intensity, prefI: it.intensity, valence: it.valence, arousal: it.arousal, abrupt: it.abrupt, exclude: (n) => n === 'SLEEPING' }, r);
      if (!name || metaOf(name)?.family !== it.family) bad.push(`${s}@${peak}`);
    }
  }
  check('every state finds a face in its family (no names in the model)', bad.length === 0, bad);
}

// ---------------------------------------------------------------- reconcile
console.log('reconcile');
{
  const m = createMind(0);
  feel(m, { type: 'tone', tone: 'rude' });
  const f = feeling(m);
  check('a rude message leaves a negative feeling underneath', f.valence < -0.5 && f.intensity >= 2, f);
  check('a strong cheerful reply to it is toned down', reconcile({ valence: 0.8, intensity: 4 }, f) === 2);
  check('a mild reply is left alone', reconcile({ valence: 0.6, intensity: 2 }, f) === null);
  check('a reply that agrees is left alone', reconcile({ valence: -0.6, intensity: 3 }, f) === null);
  check('no local feeling, no cap', reconcile({ valence: 0.9, intensity: 5 }, feeling(createMind(0))) === null);
  feel(m, { type: 'reply', valence: 0.7, arousal: 0.5 });
  check('a warm reply settles the hurt', m.drives.hurt < 0.5, m.drives);
}
check('compensation keeps more considerations from losing by count', combine([0.8, 0.8, 0.8]) > 0.8 ** 3 && combine([1, 0]) === 0);

// ---------------------------------------------------------------- tone
console.log('tone');
for (const [text, want] of [
  ['Спасибо, ты молодец!', 'praise'],
  ['Thank you, that was great', 'praise'],
  ['Ты дурак', 'rude'],
  ['спасибо, дурак', 'rude'],
  ['shut up', 'rude'],
  ['Мне сегодня грустно', 'sad'],
  ['Ура, я сдал экзамен!', 'glad'],
  ['Сколько будет 17 на 3?', null],
  ['Дураковаляние', null],
]) check(`tone «${text}» → ${want}`, toneOf(text) === want, toneOf(text));
for (const [text, want] of [
  ['Спасибо, ты молодец!', 'praise'],
  ['Ты молодец?', 'question'],
  ['Ты тупой', 'rude'],
  ['мне грустно', 'sad'],
  ['привет', 'greeting'],
]) check(`turn «${text}» → ${want}`, classifyTurn(text) === want, classifyTurn(text));

// ---------------------------------------------------------------- the history window
console.log('history window');
const conv = (n, len = 20) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}`.padEnd(len, '.') }));
const opensUser = (h) => (i) => h[i].role === 'user';
{
  const lim = limitsFrom({ max_messages: 70, max_chars: 24_000 });
  check('limits: 70 from the server gives a 50…70 window', lim.max === 70 && lim.min === 50 && lim.chars === 24_000, lim);
  const bad = limitsFrom({ max_messages: 'x', max_chars: -1 });
  check('limits: nonsense keeps the defaults', bad.max === DEFAULT_LIMITS.max && bad.chars === DEFAULT_LIMITS.chars, bad);
  check('limits: missing advertisement keeps the defaults', limitsFrom(undefined).max === DEFAULT_LIMITS.max);

  // replay a long conversation turn by turn, the way the client does
  let anchor = -1;
  const starts = [];
  let jumps = 0;
  for (let n = 1; n <= 200; n += 2) {
    const h = conv(n);
    const s = windowStart(h, anchor, lim, opensUser(h));
    if (anchor >= 0 && s !== anchor) jumps++;
    anchor = s;
    starts.push([n, s, n - s]);
  }
  const sizes = starts.map(([, , k]) => k);
  check('window: never more than max messages', Math.max(...sizes) <= lim.max, Math.max(...sizes));
  check('window: once full, never fewer than min', starts.filter(([n]) => n > lim.max).every(([, , k]) => k >= lim.min - 1), sizes.slice(-20));
  check('window: chunked — the start moves rarely (cacheable prefix)', jumps > 0 && jumps <= Math.ceil(200 / (lim.max - lim.min)) + 1, jumps);
  check('window: always starts on a user turn', starts.every(([n, s]) => conv(n)[s].role === 'user'));

  const heavy = conv(60, 1000);
  const s = windowStart(heavy, -1, lim, opensUser(heavy));
  const chars = heavy.slice(s).reduce((a, m) => a + m.content.length, 0);
  check('window: the character budget trims from the front', chars <= lim.chars && heavy.length - s >= 2, { s, chars });
  const huge = [{ role: 'user', content: 'x'.repeat(50_000) }];
  check('window: a single oversized message still goes', windowStart(huge, -1, lim, () => true) === 0);
}

console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
