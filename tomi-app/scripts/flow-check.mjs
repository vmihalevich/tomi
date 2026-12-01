/**
 * The emotion-flow policy, checked headlessly: `npm run check:flow`.
 *
 * Pure functions with a seeded RNG, so every case is deterministic; each runs across many seeds
 * because the policy draws among near-equal candidates.
 */
import {
  planFlow, shimmerPick, settleStep, attendFace, seeded, FLOW,
} from '../src/behaviour/emotion-flow.ts';
import { metaOf } from '../src/face/emotion-families.ts';
import { TRANSIENT, NEUTRAL_POOL } from '../src/face/emotions.ts';

const transient = (n) => Object.hasOwn(TRANSIENT, n);
let fails = 0;
let checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (!cond) {
    fails++;
    console.log('FAIL', msg);
  }
};
const SEEDS = 40;
const fam = (n) => metaOf(n)?.family;
const int = (n) => metaOf(n)?.intensity;
const names = (p) => p.steps.map((s) => `${s.name}${s.bridge ? '*' : ''}${s.asked ? `(<${s.asked})` : ''}`).join(' → ');

const plan = (cues, history, extra = {}, seed = 1) =>
  planFlow(cues, { now: 100_000, history, rng: seeded(seed), transient, ...extra });
const shown = (...list) => list.map(([name, ago]) => ({ name, to: 100_000 - ago }));

// 1. crying → laughing in ordinary chat is bridged and toned down
for (let seed = 0; seed < SEEDS; seed++) {
  const p = plan([{ name: 'LAUGHING', sec: 0 }], shown(['CRYING', 0]), {}, seed);
  const last = p.steps[p.steps.length - 1];
  if (seed === 0) console.log('crying → laughing:', names(p));
  ok(p.bridged, `seed ${seed}: crying→laughing not bridged`);
  ok(p.steps.length >= 2, `seed ${seed}: no bridge steps: ${names(p)}`);
  ok(fam(last.name) === 'joy' && int(last.name) <= 3, `seed ${seed}: target not a milder joy: ${names(p)}`);
  ok(fam(p.steps[0].name) !== 'joy', `seed ${seed}: first step already joy`);
  ok(p.steps.slice(0, -1).every((s) => s.bridge && s.sec === FLOW.bridgeSec), `seed ${seed}: bridge timing`);
}

// 2. ...and a laughing request on the next turn is allowed to land in full
{
  const first = plan([{ name: 'LAUGHING', sec: 0 }], shown(['CRYING', 0]));
  const shownJoy = first.steps[first.steps.length - 1].name;
  const p = plan([{ name: 'LAUGHING', sec: 0 }], shown(['CRYING', 30_000], [shownJoy, 0]));
  console.log(`next turn from ${shownJoy}:`, names(p));
  ok(p.steps.length === 1 && p.steps[0].name === 'LAUGHING', 'second turn did not reach LAUGHING');
}

// 3. a startle may cut in abruptly, and what follows the startle may jump too
for (const seed of [1, 2, 3]) {
  const p = plan([{ name: 'STARTLED', sec: 1 }, { name: 'LAUGHING', sec: 0 }], shown(['CRYING', 0]), {}, seed);
  if (seed === 1) console.log('crying → [startled, laughing]:', names(p));
  ok(p.steps.length === 2 && p.steps[0].name === 'STARTLED' && p.steps[1].name === 'LAUGHING',
    `startle not abrupt: ${names(p)}`);
}
{
  const p = plan([{ name: 'SCARED', sec: 0 }], shown(['ECSTATIC', 0]));
  ok(p.steps.length === 1 && p.steps[0].name === 'SCARED', `abrupt face bridged: ${names(p)}`);
  const q = plan([{ name: 'FURIOUS', sec: 0 }], shown(['HAPPY', 0]), { abrupt: true });
  ok(q.steps.length === 1 && q.steps[0].name === 'FURIOUS', `ctx.abrupt ignored: ${names(q)}`);
}

// 4. ordinary neighbours and same-family steps pass untouched
{
  const cases = [['SAD', 'WORRIED'], ['HAPPY', 'LAUGHING'], ['SMILE', 'FOND'], ['ANNOYED', 'EYEROLL'], ['NEUTRAL', 'HAPPY']];
  for (const [a, b] of cases) {
    const p = plan([{ name: b, sec: 0 }], shown([a, 0]));
    ok(p.steps.length === 1 && p.steps[0].name === b, `${a}→${b} should be direct: ${names(p)}`);
  }
  // a whisper of sadness to sobbing climbs by at most maxRise
  const p = plan([{ name: 'SOBBING', sec: 0 }], shown(['SIGHING', 0]));
  ok(int(p.steps[p.steps.length - 1].name) <= 1 + FLOW.maxRise, `SIGHING→SOBBING not clamped: ${names(p)}`);
  // furious → mildly indignant drops through a midway step
  const d = plan([{ name: 'OFFENDED', sec: 0 }], shown(['FURIOUS', 0]));
  console.log('furious → offended:', names(d));
  ok(d.steps.length === 2 && fam(d.steps[0].name) === 'anger', `deep drop not bridged: ${names(d)}`);
}

// 5. mood memory: listening/thinking is looked through; an old mood has faded
{
  const p = plan([{ name: 'LAUGHING', sec: 0 }], shown(['CRYING', 5000], ['THINKING', 0]));
  ok(p.bridged, `thinking face hid the crying: ${names(p)}`);
  const q = plan([{ name: 'LAUGHING', sec: 0 }], shown(['CRYING', FLOW.memory.forgetMs + 1]));
  ok(!q.bridged, `a forgotten mood still bridged: ${names(q)}`);
  const r = plan([{ name: 'HAPPY', sec: 0 }], []);
  ok(!r.bridged && r.steps[0].name === 'HAPPY', 'empty history must pass through');
}

// 6. repeated emotion extends the hold
{
  const p = plan([{ name: 'SAD', sec: 0 }], shown(['SAD', 0]));
  ok(p.extended && p.steps.length === 1 && p.steps[0].name === 'SAD', `repeat not an extension: ${names(p)}`);
  const alias = plan([{ name: 'REJECTED', sec: 0 }], shown(['SAD', 0]));
  ok(alias.extended, 'alias of the shown face not an extension');
}

// 7. shimmer stays inside the family, never stronger and at most one step weaker, never on transients or abrupt faces
{
  const anchors = ['SAD', 'HAPPY', 'ANNOYED', 'CURIOUS', 'WORRIED', 'SMUG', 'FOND', 'EMBARRASSED', 'SKEPTICAL'];
  const seen = new Set();
  for (const a of anchors) {
    for (let seed = 0; seed < SEEDS; seed++) {
      const s = shimmerPick(a, a, seeded(seed), transient);
      if (!s) continue;
      seen.add(`${a}→${s}`);
      ok(fam(s) === fam(a), `shimmer ${a}→${s} left the family`);
      ok(int(s) - int(a) <= FLOW.shimmer.maxUp && int(a) - int(s) <= FLOW.shimmer.maxDelta, `shimmer ${a}→${s} intensity jump`);
      ok(!transient(s) && !metaOf(s).abrupt, `shimmer ${a}→${s} picked a one-shot`);
      ok(s !== a, 'shimmer picked the anchor');
    }
  }
  console.log('shimmer pairs:', [...seen].join(' '));
  ok(shimmerPick('NEUTRAL', 'NEUTRAL', seeded(1)) === undefined, 'calm should not shimmer');
  ok(shimmerPick('CODING', 'CODING', seeded(1)) === undefined, 'activities should not shimmer');
}

// 8. settling walks down the family and ends on a resting calm face
for (const start of ['SOBBING', 'LAUGHING', 'FURIOUS', 'MINDBLOWN', 'EATING', 'LOVE']) {
  for (let seed = 0; seed < 10; seed++) {
    const rng = seeded(seed);
    const path = [start];
    let cur = start;
    for (let i = 0; i < 6; i++) {
      const n = settleStep(cur, rng, { transient, calmPool: NEUTRAL_POOL });
      if (!n) break;
      path.push(n);
      cur = n;
    }
    if (seed === 0) console.log('settle:', path.join(' → '));
    ok(NEUTRAL_POOL.includes(cur), `settle from ${start} ended on ${cur}`);
    for (let i = 1; i < path.length; i++) {
      const a = metaOf(path[i - 1]);
      const b = metaOf(path[i]);
      ok(b.family === 'calm' || b.intensity < a.intensity || b.family !== a.family,
        `settle ${path[i - 1]}→${path[i]} did not calm down`);
    }
    ok(path.length <= 4, `settle from ${start} too long: ${path.join(' → ')}`);
  }
}

// 9. listening/thinking replaces only a light mood
{
  ok(attendFace('CRYING', 'think', seeded(1)) === null, 'thinking replaced crying');
  ok(attendFace('ANGRY', 'listen', seeded(1)) === null, 'listening replaced anger');
  ok(fam(attendFace('NEUTRAL', 'think', seeded(1))) === 'thought', 'neutral did not think');
  ok(attendFace('NEUTRAL', 'listen', seeded(1)) === 'LISTENING', 'neutral did not listen');
}

// 10. a whole conversation: no unbridged opposite-valence jump between shown faces
{
  const rng = seeded(7);
  const asks = ['HAPPY', 'CRYING', 'LAUGHING', 'FURIOUS', 'SMILE', 'SOBBING', 'ECSTATIC'];
  const hist = [];
  let t = 0;
  const seq = [];
  for (const a of asks) {
    t += 8000;
    const p = planFlow([{ name: a, sec: 0 }], { now: t, history: hist.map((h) => ({ ...h })), rng, transient });
    for (const s of p.steps) {
      if (hist.length) hist[hist.length - 1].to = t;
      hist.push({ name: s.name, to: t });
      seq.push(s.name + (s.bridge ? '*' : ''));
    }
  }
  console.log('conversation:', seq.join(' → '));
  for (let i = 1; i < hist.length; i++) {
    const a = metaOf(hist[i - 1].name);
    const b = metaOf(hist[i].name);
    ok(Math.abs(a.valence - b.valence) <= 1.2 || a.family === 'calm' || b.family === 'calm',
      `jump ${hist[i - 1].name}→${hist[i].name}`);
  }
}

console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
