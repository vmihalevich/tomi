/**
 * Headless check of Tomi's own life: the room classifier against synthetic signals, and the
 * pure scheduling decisions in behaviour/life-model.ts. `npm run check:life`.
 *
 * The signals are built here from first principles (harmonic voices, beats, noise) with a
 * seeded random source, so every run hears exactly the same ten seconds.
 */
import { classifyRoom, roomFeatures, to16k, RATE } from '../src/audio/ambient-classify.ts';
import {
  LIFE, pickKind, MODEL_KINDS, BODY_KINDS, wakeAt, bedtimeDue, inBedtimeWindow, nightKey,
  weatherChange, remember,
} from '../src/behaviour/life-model.ts';
import { classifyTurn, openingBeat, instantBeat, nextBeat, gazeAt, beatIds, WAIT } from '../src/behaviour/waiting-model.ts';
import { noteSpoken, noteSilenced, isEcho } from '../src/audio/echo.ts';
import { drift, care, lowest, sleepFactor, sanitize, fullNeeds, NEEDS } from '../src/behaviour/needs-model.ts';

let failed = 0;
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${ok || !detail ? '' : ` — ${detail}`}`);
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SECONDS = 10;
const N = RATE * SECONDS;

/** a voiced sound: a few harmonics of a gliding pitch, under an attack/decay envelope */
function voice(out, r, at, ms, f0, f1, amp, breath = 0.1) {
  const n = Math.floor((ms / 1000) * RATE);
  const start = Math.floor(at * RATE);
  let ph = 0;
  for (let i = 0; i < n && start + i < out.length; i++) {
    const t = i / n;
    const f = f0 + (f1 - f0) * t;
    ph += (2 * Math.PI * f) / RATE;
    const env = Math.min(1, t * 8) * Math.min(1, (1 - t) * 6);
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(ph * h) / h;
    v = v * 0.6 + (r() * 2 - 1) * breath;
    out[start + i] += v * env * amp;
  }
}

function noise(out, r, amp, brown = false) {
  let b = 0;
  for (let i = 0; i < out.length; i++) {
    const w = r() * 2 - 1;
    if (brown) {
      b = (b + w * 0.02) * 0.998;
      out[i] += b * amp * 8;
    } else out[i] += w * amp;
  }
}

const signals = {
  silence() {
    const r = rng(1);
    const x = new Float32Array(N);
    noise(x, r, 0.0006);
    return x;
  },
  speech() {
    const r = rng(2);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    let t = 0.3;
    while (t < SECONDS - 0.5) {
      // a phrase of 3-9 syllables, then a breath
      const syl = 3 + Math.floor(r() * 7);
      for (let k = 0; k < syl && t < SECONDS - 0.3; k++) {
        const ms = 110 + r() * 170;
        const f = 110 + r() * 70;
        voice(x, r, t, ms, f, f * (0.85 + r() * 0.3), 0.05 + r() * 0.05);
        t += ms / 1000 + 0.03 + r() * 0.12;
      }
      t += 0.25 + r() * 0.5;
    }
    return x;
  },
  speechHigh() {
    // a higher voice talking faster: pitch alone must not make it laughter
    const r = rng(8);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    let t = 0.2;
    while (t < SECONDS - 0.5) {
      const syl = 4 + Math.floor(r() * 8);
      for (let k = 0; k < syl && t < SECONDS - 0.3; k++) {
        const ms = 90 + r() * 150;
        const f = 190 + r() * 80;
        voice(x, r, t, ms, f, f * (0.8 + r() * 0.4), 0.04 + r() * 0.06);
        t += ms / 1000 + 0.02 + r() * 0.1;
      }
      t += 0.2 + r() * 0.6;
    }
    return x;
  },
  melody() {
    // legato notes with no drums at all: a hummed tune, a piano piece
    const r = rng(9);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    const notes = [262, 294, 330, 349, 392, 440, 392, 349, 330, 294];
    let t = 0;
    let i = 0;
    while (t < SECONDS) {
      const ms = 380 + r() * 300;
      const f = notes[i++ % notes.length];
      voice(x, r, t, ms + 60, f, f, 0.06, 0.01);
      t += ms / 1000;
    }
    return x;
  },
  laughter() {
    const r = rng(3);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    let t = 0.4;
    while (t < SECONDS - 1.5) {
      const pulses = 5 + Math.floor(r() * 4);
      const f = 260 + r() * 60;
      for (let k = 0; k < pulses; k++) {
        voice(x, r, t, 95, f * (1 - k * 0.02), f * (0.95 - k * 0.02), 0.1, 0.25);
        t += 0.2;
      }
      t += 0.9 + r() * 0.8;
    }
    return x;
  },
  music() {
    const r = rng(4);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    const chords = [[220, 277, 330], [196, 247, 294], [175, 220, 262], [196, 247, 294]];
    const beat = 0.5;
    for (let i = 0; i < N; i++) {
      const t = i / RATE;
      const c = chords[Math.floor(t / (beat * 4)) % chords.length];
      let v = 0;
      for (const f of c) v += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t);
      x[i] += v * 0.02;
      // a kick on every beat: a short falling sine
      const into = t % beat;
      if (into < 0.12) x[i] += Math.sin(2 * Math.PI * (60 + 90 * (0.12 - into)) * into) * 0.12 * (1 - into / 0.12);
    }
    return x;
  },
  loud() {
    const r = rng(5);
    const x = new Float32Array(N);
    noise(x, r, 0.0008);
    let t = 1;
    for (let k = 0; k < 4; k++) {
      voice(x, r, t, 600, 260, 300, 0.55, 0.15);
      t += 1.4;
    }
    for (let i = 0; i < N; i++) x[i] = Math.max(-0.95, Math.min(0.95, x[i]));
    return x;
  },
  noise() {
    const r = rng(6);
    const x = new Float32Array(N);
    // a fan: steady broadband noise well above the floor
    noise(x, r, 0.02);
    return x;
  },
  rumble() {
    const r = rng(7);
    const x = new Float32Array(N);
    noise(x, r, 0.01, true);
    return x;
  },
};

const want = { silence: 'silence', speech: 'speech', speechHigh: 'speech', melody: 'music', laughter: 'laughter', music: 'music', loud: 'loud', noise: 'noise', rumble: 'noise' };
const verbose = process.argv.includes('--features');

console.log('room classifier');
for (const [name, make] of Object.entries(signals)) {
  const x = make();
  const t0 = performance.now();
  const got = classifyRoom(x);
  const ms = performance.now() - t0;
  const f = roomFeatures(x);
  const fmt = Object.entries(f).map(([k, v]) => `${k}=${typeof v === 'number' ? +v.toFixed(3) : v}`).join(' ');
  if (verbose) console.log(`        ${name}: ${fmt} (${ms.toFixed(0)} ms)`);
  check(`${name} is heard as ${want[name]}`, got === want[name], `got ${got}: ${fmt}`);
}

{
  // the same speech at 48 kHz, through the downsampler
  const s16 = signals.speech();
  const s48 = new Float32Array(s16.length * 3);
  for (let i = 0; i < s48.length; i++) s48[i] = s16[Math.floor(i / 3)];
  check('speech recorded at 48 kHz survives the downsampler', classifyRoom(to16k(s48, 48_000)) === 'speech');
  check('a 44.1 kHz buffer comes out at the right length',
    Math.abs(to16k(new Float32Array(44_100), 44_100).length - RATE) <= 1);
}
{
  const t0 = performance.now();
  classifyRoom(signals.music());
  const ms = performance.now() - t0;
  check('ten seconds are classified in well under a second', ms < 800, `${ms.toFixed(0)} ms`);
}

console.log('scheduling');
{
  const r = rng(11);
  let last = null;
  let repeats = 0;
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const k = pickKind(MODEL_KINDS, last, r, 15);
    if (k === last) repeats++;
    seen.add(k);
    last = k;
  }
  check('a model kind never comes twice in a row', repeats === 0, `${repeats} repeats`);
  const live = Object.keys(MODEL_KINDS).filter((k) => MODEL_KINDS[k] > 0);
  check('every weighted model kind is reachable by day', live.every((k) => seen.has(k)), [...seen].join(','));
  check('a zero-weight kind never comes up', [...seen].every((k) => MODEL_KINDS[k] > 0), [...seen].join(','));

  let advice = 0;
  let toot = 0;
  for (let i = 0; i < 300; i++) {
    if (pickKind(MODEL_KINDS, null, r, 23) === 'advice') advice++;
    if (pickKind(BODY_KINDS, null, r, 8) === 'toot') toot++;
  }
  check('no advice late at night', advice === 0);
  check('no fart before ten in the morning', toot === 0);
}
{
  const r = rng(12);
  const day = new Date(2026, 10, 4, 14, 0);
  const nap = wakeAt(day, r, 22, 6) - day.getTime();
  check('a daytime nap lasts 15–40 min', nap >= LIFE.napMs[0] && nap <= LIFE.napMs[1], `${nap / 60000} min`);
  const late = new Date(2026, 10, 4, 23, 10);
  const w = new Date(wakeAt(late, r, 22, 6));
  check('falling asleep at 23:10 wakes the next morning around seven',
    w.getDate() === 5 && w.getHours() >= 7 && w.getHours() < 8, w.toString());
  const small = new Date(2026, 10, 5, 2, 0);
  const w2 = new Date(wakeAt(small, r, 22, 6));
  check('falling asleep at 02:00 wakes the same morning', w2.getDate() === 5 && w2.getHours() === 7, w2.toString());
}
{
  const at = (h, m) => new Date(2026, 10, 5, h, m);
  check('00:45 is bedtime, 23:59 and 05:00 are not',
    inBedtimeWindow(at(0, 45)) && !inBedtimeWindow(new Date(2026, 10, 4, 23, 59)) && !inBedtimeWindow(at(5, 0)));
  check('00:30 and 04:59 belong to the same night', nightKey(at(0, 30)) === nightKey(at(4, 59)));
  const base = { now: at(1, 10), idleMs: 30 * 60_000, pointerMs: 60_000, focused: false, lastNight: null };
  check('bedtime is due after 25 min of quiet with someone at the machine', bedtimeDue(base));
  check('but not twice in one night', !bedtimeDue({ ...base, lastNight: nightKey(base.now) }));
  check('and not to an empty room', !bedtimeDue({ ...base, pointerMs: 40 * 60_000 }));
  check('and not while they are still busy', !bedtimeDue({ ...base, idleMs: 10 * 60_000 }));
}
{
  const sky = (code, tempC = 15, windMs = 3) => ({ code, tempC, windMs });
  check('the first reading is not news', weatherChange(null, sky('rain')) === null);
  check('rain starting is news', weatherChange(sky('overcast'), sky('rain')) === 'rain_started');
  check('rain going on is not', weatherChange(sky('rain'), sky('showers')) === null);
  check('snow is its own news', weatherChange(sky('rain'), sky('snow')) === 'snow_started');
  check('thunder outranks everything', weatherChange(sky('rain'), sky('thunder')) === 'thunder');
  check('clearing after rain is news', weatherChange(sky('rain'), sky('clear')) === 'cleared');
  check('crossing 30 °C is news', weatherChange(sky('clear', 29), sky('clear', 31)) === 'very_hot');
  check('a strong wind rising is news', weatherChange(sky('clear', 15, 5), sky('clear', 15, 14)) === 'windy');
  check('a cloud passing is not', weatherChange(sky('clear'), sky('partly_cloudy')) === null);
}
{
  let l = [];
  for (const s of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'b']) l = remember(l, s);
  check('recent lines keep the last six, newest last, without duplicates',
    l.length === 6 && l[5] === 'b' && l.filter((x) => x === 'b').length === 1, l.join(','));
}

// ---- the wait between a phrase and the reply ----
{
  const cases = [
    ['Почему небо голубое?', 'question'], ['как дела', 'question'], ['what time is it', 'question'],
    ['ахахах ну ты даёшь', 'joke'], ['расскажи анекдот', 'joke'], ['haha nice', 'joke'], ['ну ты и тролль))', 'joke'],
    ['включи музыку', 'command'], ['напомни купить хлеб', 'command'], ['set a timer', 'command'],
    ['Привет!', 'greeting'], ['hello there', 'greeting'], ['доброе утро', 'greeting'],
    ['мне сегодня грустно', 'sad'], ['I feel lonely', 'sad'],
    ['это потрясающе!', 'exclaim'], ['я купил велосипед', 'statement'], ['', 'statement'],
    ['хаос в голове', 'statement'], ['показатель вырос', 'statement'],
  ];
  for (const [text, want] of cases) {
    const got = classifyTurn(text);
    check(`"${text}" reads as ${want}`, got === want, got);
  }
}
{
  const r = rng(7);
  const kinds = ['question', 'joke', 'command', 'greeting', 'sad', 'praise', 'rude', 'exclaim', 'statement'];
  let repeats = 0;
  let total = 0;
  const seen = new Set();
  for (const kind of kinds) {
    const recent = [];
    for (let turn = 0; turn < 20; turn++) {
      const used = [openingBeat(kind, recent, r).id];
      for (let t = 1000; t < 9000; t += 1300) used.push(nextBeat(kind, t, used, recent, r).id);
      for (let i = 1; i < used.length; i++) {
        total++;
        if (used[i] === used[i - 1]) repeats++;
      }
      used.forEach((id) => seen.add(id));
      recent.push(...used.slice(-WAIT.avoidKeep));
      recent.splice(0, Math.max(0, recent.length - WAIT.avoidKeep));
    }
  }
  check('no beat follows itself', repeats === 0, `${repeats}/${total}`);
  const all = beatIds();
  check('every beat is reachable', all.every((id) => seen.has(id)), all.filter((id) => !seen.has(id)).join(','));
  const opens = new Set();
  const r2 = rng(3);
  const recent = [];
  for (let i = 0; i < 6; i++) {
    const b = openingBeat('question', recent, r2);
    opens.add(b.id);
    recent.push(b.id);
    if (recent.length > WAIT.avoidKeep) recent.shift();
  }
  check('consecutive questions do not open the same way every time', opens.size > 1);
  let inside = true;
  for (const path of ['aside', 'roll', 'down', 'center']) {
    for (let p = 0; p <= 1; p += 0.05) {
      for (const d of [-1, 1]) {
        const g = gazeAt(path, p, d);
        if (Math.abs(g.x) > 11 || Math.abs(g.y) > 6.5) inside = false;
      }
    }
  }
  check('gaze paths stay inside the socket', inside);
}

// ---- needs ----
{
  const H = 3_600_000;
  const n = drift(fullNeeds(), 6 * H, { asleep: false, company: false });
  check('six lonely hours make Tomi lonely', n.social < NEEDS.low + 0.05, n.social.toFixed(2));
  check('company keeps loneliness away',
    drift(fullNeeds(), 6 * H, { asleep: false, company: true }).social === fullNeeds().social);
  const tired = { energy: 0.2, social: 0.9, fun: 0.9 };
  check('sleep restores energy', drift(tired, 3 * H, { asleep: true, company: false }).energy > 0.9);
  check('the lowest need is named', lowest({ energy: 0.9, social: 0.1, fun: 0.25 }) === 'social');
  check('no need is low when all are fine', lowest(fullNeeds()) === null);
  check('a tired Tomi sleeps sooner', sleepFactor(tired) < 1 && sleepFactor(fullNeeds()) === 1);
  check('care clamps at 1', care(fullNeeds(), 'energy', 5).energy === 1);
  const bad = sanitize({ energy: 'x', social: -3, fun: NaN });
  check('garbage in storage reads as sane needs',
    bad.energy === 1 && bad.social === 0 && bad.fun === fullNeeds().fun);
}

console.log('instant reaction');
{
  const fixed = (v) => () => v;
  check('a short yes is a nod', instantBeat(classifyTurn('да, давай'), 'да, давай', null, [], Math.random).id === 'yes-yes');
  check('a short no is a shake', instantBeat(classifyTurn('нет'), 'нет', 'nod', [], Math.random).id === 'no-no');
  // the prior raises its reaction's share across many draws
  const share = (prior) => {
    let n = 0;
    for (let i = 0; i < 400; i++) if (instantBeat('statement', 'я сегодня ходил в парк', prior, [], Math.random).id === 'no-no') n++;
    return n / 400;
  };
  check('the prior from the model biases the pick', share('shake') > share(null) + 0.2, `${share('shake')} vs ${share(null)}`);
  check('without a prior a statement never shakes', share(null) === 0);
  const joke = instantBeat('joke', 'ахах смешно', 'ponder', [], fixed(0));
  check('a joke keeps its own opener', !['look-up', 'ponder', 'i-see', 'yes-yes', 'no-no'].includes(joke.id), joke.id);
  check('the up gaze lifts the eyes', gazeAt('up', 0.5, 1).y < 0);
}

console.log('echo');
noteSpoken('Да, конечно! Хочешь, расскажу тебе сказку про кота?');
check("echo: Tomi's own sentence heard back is dropped", isEcho('хочешь расскажу тебе сказку про кота'));
check("echo: a short final answer is never dropped, even in Tomi's words",
  !isEcho('да') && !isEcho('Да, конечно') && !isEcho('хочешь сказку'));
check("echo: a short partial in Tomi's words still does not barge in", isEcho('расскажу сказку', { partial: true }));
check('echo: something else said over Tomi gets through', !isEcho('подожди я хотел спросить про погоду завтра'));
noteSilenced();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
