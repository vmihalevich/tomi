/**
 * Eyes, delivery, goodbyes and the mood of the day, checked on a simulated clock with seeded
 * randomness: `npm run check:alive`.
 */
import { createGaze, stepGaze, cueGaze, contact, LOOK } from '../src/behaviour/gaze-model.ts';
import { marksOf, createReveal, stepReveal, headMove, yesNo, pace, DELIVERY } from '../src/behaviour/delivery-model.ts';
import { createCompany, heard, back, spokeFirst, mayOpen, gentle, restValence, moodNow, COMPANY } from '../src/behaviour/company-model.ts';
import { momentOf } from '../src/behaviour/moment.ts';
import { toneOf } from '../src/behaviour/appraise.ts';
import { planFlow, seeded } from '../src/behaviour/emotion-flow.ts';
import { classifyTurn, gazeAt, instantBeat, toolBeat } from '../src/behaviour/waiting-model.ts';
import { momentOf as serverMoment } from '../../tomi-backend/src/ai/moment.ts';
import { LIFE, MODEL_KINDS, pickKind } from '../src/behaviour/life-model.ts';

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

// ---------------------------------------------------------------- eyes
console.log('eyes');
const ctx = (over = {}) => ({ mode: 'idle', bias: { x: 0, y: 0 }, averted: false, inputX: 0, alone: false, weather: false, ...over });
/** Ticks at 60 fps; returns where the eyes were, the emotion's own aim included. */
function watch(c, ms, seed = 1, s = createGaze()) {
  const r = seeded(seed);
  const at = [];
  let moves = 0;
  let prev = null;
  for (let t = 0; t <= ms; t += 16) {
    const p = stepGaze(s, c, t, r);
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > 0.01) moves++;
    prev = { ...p };
    at.push({ x: p.x + c.bias.x, y: p.y + c.bias.y, raw: prev });
  }
  return { at, moves, s };
}
const met = (w) => w.at.filter((p) => Math.hypot(p.x, p.y) < 4.5).length / w.at.length;
for (const [name, bias] of [['calm', { x: 0, y: 0 }], ['sad', { x: 0, y: 6 }], ['thinking', { x: -6, y: -9 }]]) {
  const share = met(watch(ctx({ mode: 'talk', bias }), 20_000));
  check(`talking with a ${name} face: the eyes are on the person`, share > 0.85, share);
}
check('talking shyly: the face keeps looking away', contact(ctx({ mode: 'talk', bias: { x: 6, y: 5 }, averted: true })).x === 0);
{
  const w = watch(ctx({ mode: 'listen', inputX: 4 }), 30_000);
  const read = w.at.filter((p) => p.y > 3).length / w.at.length;
  check('while they type: reads along the input and looks up at them', read > 0.35 && read < 0.85 && met(w) > 0.12, { read, met: met(w) });
}
check('while the model is asked: leaves the eyes to the waiting beats', watch(ctx({ mode: 'wait' }), 8000).moves === 0);
{
  const w = watch(ctx({ alone: true }), 10 * 60_000, 7);
  const big = w.at.filter((p) => Math.hypot(p.x, p.y) > 7).length / w.at.length;
  check('alone: looks around the room and keeps coming back to the person', met(w) > 0.25 && big > 0.2, { met: met(w), big });
  check('alone: rests on things, no restless flicker', w.moves / 10 < 45 && w.moves / 10 > 12, `${w.moves / 10} moves a minute`);
  check('never past the edge of the eye', w.at.every((p) => Math.abs(p.raw.x) <= LOOK.xMax && Math.abs(p.raw.y) <= LOOK.yMax));
  const seen = (weather) => watch(ctx({ weather }), 10 * 60_000, 3).at.filter((p) => p.x < -6 && p.y < 0).length;
  check('rain outside: the window gets more looks', seen(true) > seen(false) * 1.3, [seen(true), seen(false)]);
  const half = (from) => w.at.slice(from, from + 1500).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  check('no loop: two stretches are never the same', half(0).join() !== half(9000).join());
}
{
  const s = createGaze();
  const c = ctx({ mode: 'talk' });
  const r = seeded(4);
  stepGaze(s, c, 0, r);
  cueGaze(s, 'aside', 100, r);
  const off = Math.abs(stepGaze(s, c, 400, r).x) > 4;
  for (let t = 400; t < 1400; t += 16) stepGaze(s, c, t, r);
  check('looking for a word: eyes off to a side, then back', off && Math.hypot(s.target.x, s.target.y) < 3, s.target);
}

// ---------------------------------------------------------------- delivery
console.log('delivery');
const kinds = (t) => marksOf(t).map((m) => m.kind).join(' ');
check('marks: phrases, not decimals or times', kinds('Да, 3.5 км. Правда? В 12:30... Ну') === 'comma stop ask trail', kinds('Да, 3.5 км. Правда? В 12:30... Ну'));
check('marks: scripts without spaces pause too', kinds('そうだね、雨。いいね！') === 'comma stop bang', kinds('そうだね、雨。いいね！'));
/** The whole text at once, or `cps` characters a second. */
function say(text, cps = Infinity) {
  const v = createReveal();
  const pauses = [];
  for (let t = 0; t < 60_000; t += 16) {
    const len = Math.min(text.length, Math.floor((t / 1000) * cps) || (cps === Infinity ? text.length : 0));
    const m = stepReveal(v, marksOf(text.slice(0, len)), len, t, 16);
    if (m) pauses.push(m.kind);
    if (v.ch >= text.length) return { ms: t, pauses };
  }
  return { ms: Infinity, pauses };
}
const LONG = 'Свет дробится о воздух. Синий рассеивается сильнее красного, поэтому он летит отовсюду... а на закате путь длиннее, и остаётся рыжий.';
const long = say(LONG, 90);
check('a two-sentence answer takes as long as saying it, not a second', long.ms > 2200 && long.ms < 4500, long);
check('it breathes at the full stop and hesitates at the dots', long.pauses.includes('stop') && long.pauses.includes('trail'), long.pauses);
check('a short line is not held up', say('Блин. Паршиво.').ms < 900, say('Блин. Паршиво.'));
check('the longest reply is out within six seconds', say(`${LONG} ${LONG}`.slice(0, 280)).ms < 6000, say(`${LONG} ${LONG}`.slice(0, 280)));
check('the pace never runs away', pace(1000) <= DELIVERY.rushMax / DELIVERY.charMs);
check('yes and no in many languages', ['Да, он.', 'Yep.', 'Sí, claro', 'はい', '对'].every((s) => yesNo(s) === 'yes') &&
  ['Нет.', 'No way', 'Nein', '不是'].every((s) => yesNo(s) === 'no') && yesNo('Дача') === null && yesNo('Notes') === null);
{
  const r = seeded(2);
  check('the head agrees with the words', headMove('Нет.', 'stop', true, false, r) === 'shake' && headMove('Да.', 'stop', true, false, r) === 'nod' && headMove('А что?', 'ask', false, false, r) === 'tilt');
  const moves = Array.from({ length: 200 }, () => headMove('Блин!', 'bang', true, true, r));
  check('after something painful: only a slow nod', moves.every((m) => m === null || m === 'beat'));
}

// ---------------------------------------------------------------- waiting
console.log('waiting');
check('each kind of lookup has its own look', new Set(['memory_search', 'search_web', 'reminders_create', 'calculate'].map((n) => toolBeat(n)?.id)).size === 4 && toolBeat('unknown') === null);
check('reading eyes stay inside the socket', Array.from({ length: 101 }, (_, i) => gazeAt('read', i / 100, 1)).every((g) => Math.abs(g.x) <= 11 && Math.abs(g.y) <= 6));
check('a bare yes or no is mirrored in other languages too', instantBeat('statement', 'Genau!', null, [], seeded(1)).id === 'yes-yes' && instantBeat('statement', 'いいえ', null, [], seeded(1)).id === 'no-no');
check('a death is never met with a grin', classifyTurn('сегодня умер мой дед') === 'sad' && classifyTurn('my dad died last night') === 'sad');
{
  const now = 100_000;
  const bridges = new Set();
  for (let i = 0; i < 300; i++) {
    for (const from of ['FOND', 'HAPPY', 'SMILE']) {
      const plan = planFlow([{ name: 'SAD', sec: 5 }], { now, history: [{ name: from, to: now }], rng: seeded(i), transient: () => false });
      for (const x of plan.steps) if (x.bridge) bridges.add(x.name);
    }
  }
  check('on the way to a sad face he does not look distracted', bridges.size > 0 && !bridges.has('DISTRACTED'), [...bridges]);
}
{
  const lines = ['сегодня умер мой дед', 'не хочу жить', 'I want to kill myself', 'ладно, я спать', 'gute nacht', 'ок', 'また明日', 'привет', 'why is the sky blue?', 'мы расстались', 'thanks, bye'];
  const apart = lines.filter((s) => (serverMoment(s) ?? null) !== momentOf(s));
  check('client and server read the same moments', apart.length === 0, apart);
}

// ---------------------------------------------------------------- company
console.log('company');
const HOUR = 3600_000;
const hear = (c, text, t) => heard(c, momentOf(text), toneOf(text), t);
{
  const c = createCompany();
  hear(c, 'ладно, я спать', 1000);
  check('after a goodbye: not a word more', !mayOpen(c, 10 * HOUR));
  check('the click that closes the door is not a return, a later one is', !back(c, 5000) && back(c, HOUR) && mayOpen(c, HOUR));
}
{
  const c = createCompany();
  hear(c, 'привет', 1);
  spokeFirst(c, 100);
  const one = mayOpen(c, 200);
  spokeFirst(c, 300);
  check('two lines into silence are enough', one && !mayOpen(c, HOUR) && mayOpen(c, 300 + COMPANY.forgetMs + 1));
  hear(c, 'я тут', HOUR);
  check('an answer opens the door again', mayOpen(c, HOUR + 1));
}
{
  const c = createCompany();
  hear(c, 'сегодня умер мой дед', 1);
  check('a painful day: gentle for hours, then not for ever', gentle(c, 3 * HOUR) && !gentle(c, 9 * HOUR));
  check('and it stays with him', c.mood?.cause === 'sad' && restValence(c, HOUR) < -0.05);
  const drawn = new Set(Array.from({ length: 400 }, (_, i) => pickKind(MODEL_KINDS, null, seeded(i), 14, true)));
  check('no jokes and no silliness are drawn then', !drawn.has('joke') && !drawn.has('silly') && !drawn.has('advice') && drawn.size > 0, [...drawn]);
}
{
  const c = createCompany();
  hear(c, 'ты тупой', 0);
  const now = moodNow(c.mood, 0);
  check('a rude word stings, less every hour', c.mood.cause === 'rude' && moodNow(c.mood, 5 * HOUR) < now * 0.51 && moodNow(c.mood, 24 * HOUR) < COMPANY.mood.min);
  hear(c, 'спасибо, ты лучший', 60_000);
  check('a kind word wears it off before it cheers', c.mood.cause === 'rude' && c.mood.strength < now * 0.5, c.mood);
  hear(c, 'спасибо, ты лучший', 120_000);
  check('and then it does', c.mood.cause === 'praise');
}
check('his own lines stay rare', LIFE.modelPerDay <= 10);

console.log(`\n${checks} checks, ${fails} failed`);
process.exitCode = fails ? 1 : 0;
