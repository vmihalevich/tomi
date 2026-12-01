/**
 * The reading trainer's numbers, checked without a browser: word timing, every branch
 * of the base update, the session plan and the
 * library's shape. The modules under src/reading are pure, so tsx loads them directly.
 *
 * Usage: npm run check:reading
 */
import { tokenize, orpIndex } from '../src/reading/tokens.ts';
import { intervals, spanIntervals, totalMs } from '../src/reading/pace.ts';
import {
  startFor, planSession, nextBase, breakBase, calibratedBase, clampBase, dayKey, daysBetween, BREAK_MS,
} from '../src/reading/progression.ts';
import { LIBRARY, LEVEL_WORDS, pickText, textLangFor } from '../src/reading/library/index.ts';

let failed = 0;
let passed = 0;
function ok(cond, what) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL ${what}`);
  }
}
const eq = (a, b, what) => ok(a === b, `${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
const sum = (xs) => xs.reduce((s, x) => s + x, 0);

// ---- tokens ------------------------------------------------------------------------------

{
  const t = tokenize('Hello, world. A well-known «quote» here!\n\nNext 42 paragraph — yes', 'en');
  eq(t.map((x) => x.text).join('|'), 'Hello,|world.|A|well-known|«quote»|here!|Next|42|paragraph —|yes', 'token split');
  eq(t[0].pause, 1, 'comma is a clause pause');
  eq(t[1].pause, 2, 'full stop ends a sentence');
  eq(t[5].pause, 3, 'blank line ends a paragraph');
  eq(t[7].num, true, 'digits are a number');
  eq(t[8].pause, 1, 'a dash is a clause pause');
  eq(t[3].len, 10, 'hyphenated compound length');
  eq(t[4].text[t[4].orp], 'u', 'ORP skips the opening quote');
  const ja = tokenize('今日は晴れです。', 'ja');
  ok(ja.length >= 2 && ja[ja.length - 1].text.endsWith('。'), 'CJK splits into segmenter words');
  eq([1, 2, 5, 6, 9, 10, 13, 14, 30].map(orpIndex).join(','), '0,1,1,2,2,3,3,4,4', 'ORP by length');
  eq(tokenize('', 'en').length, 0, 'empty text');
}

// ---- pace: criterion 1 -------------------------------------------------------------------

{
  const samples = [
    ...LIBRARY.map((x) => [x.body, x.lang]),
    ['One.', 'en'],
    ['Numbers 1, 22, 333; long-winded extraordinarily-long words: incomprehensibilities!', 'en'],
    ['Привет, мир — это тест.\nВторая строка 2026 года.', 'ru'],
    ['こんにちは。今日はいい天気ですね。', 'ja'],
  ];
  for (const wpm of [20, 37, 160, 333, 1000]) {
    for (const [text, lang] of samples) {
      const tk = tokenize(text, lang);
      const iv = intervals(tk, wpm);
      const want = (tk.length * 60000) / wpm;
      ok(Math.abs(sum(iv) - want) <= 1, `pace sum ${wpm} wpm, ${tk.length} words: ${sum(iv)} vs ${want}`);
      ok(iv.every((x) => x > 0), 'every interval positive');
    }
  }
  const tk = tokenize('Short, longerwordhere. End', 'en');
  const iv = intervals(tk, 100);
  ok(iv[1] > iv[0] && iv[0] > iv[2], 'sentence end and long word dwell longer than a comma word, which beats a plain one');
  eq(intervals([], 200).length, 0, 'no tokens, no intervals');

  const body = tokenize(LIBRARY.find((x) => x.level === 4).body, 'en');
  const plan = planSession(body.length);
  const spans = plan.map((s) => ({ from: s.from, to: s.to, wpm: 150 * s.mult }));
  const all = spanIntervals(body, spans);
  eq(all.length, body.length, 'one interval per word across spans');
  let at = 0;
  for (const s of spans) {
    const part = all.slice(s.from, s.to);
    ok(Math.abs(sum(part) - totalMs(s.to - s.from, s.wpm)) <= 1, `span ${s.from}-${s.to} averages its own speed`);
    at += part.length;
  }
  eq(at, body.length, 'spans cover the text');
}

// ---- age table and session plan ---------------------------------------------------------

{
  const rows = [
    [5, 30, 70, 'pacer', 1], [7, 30, 70, 'pacer', 1], [8, 50, 110, 'pacer', 2], [9, 70, 150, 'pacer', 2],
    [10, 85, 180, 'rsvp', 3], [12, 100, 220, 'rsvp', 3], [13, 130, 320, 'rsvp', 4], [15, 130, 320, 'rsvp', 4],
    [16, 160, 500, 'rsvp', 4], [64, 160, 500, 'rsvp', 4], [65, 140, 400, 'rsvp', 4], [null, 160, 500, 'rsvp', 4],
  ];
  for (const [age, start, max, view, level] of rows) {
    const b = startFor(age);
    eq(`${b.start}/${b.max}/${b.view}/${b.level}`, `${start}/${max}/${view}/${level}`, `age ${age}`);
  }

  const p = planSession(100);
  eq(p.map((s) => `${s.kind}:${s.from}-${s.to}@${s.mult}`).join(' '),
    'warmup:0-15@0.9 work:15-65@1 sprint:65-85@1.22 return:85-100@1.03', 'session plan of 100 words');
  const p7 = planSession(7);
  eq(p7[3].to, 7, 'plan always ends at the last word');
  ok(p7.every((s, i) => i === 0 || s.from === p7[i - 1].to), 'plan spans are contiguous');
}

// ---- nextBase: criterion 2 --------------------------------------------------------------

{
  const today = '2026-10-21';
  const base = { base: 200, max: 500, today, changes: [] };

  let r = nextBase({ ...base, correct: 3, total: 3 });
  eq(r.base, 204, 'c=1 → +2 %');
  eq(r.verdict, 'up', 'c=1 verdict');
  eq(r.change?.why, 'up', 'a rise is logged');

  r = nextBase({ ...base, correct: 4, total: 5 });
  eq(r.base, 204, 'c=0.8 is a rise (boundary)');

  r = nextBase({ ...base, base: 30, max: 70, correct: 3, total: 3 });
  eq(r.base, 31, '+2 % of 30 rounds to +1 (minimum)');

  r = nextBase({ ...base, correct: 2, total: 3 });
  eq(r.base, 200, 'c=0.67 holds');
  eq(r.change, null, 'a hold logs nothing');
  r = nextBase({ ...base, correct: 3, total: 5 });
  eq(r.verdict, 'hold', 'c=0.6 holds (boundary)');

  r = nextBase({ ...base, correct: 1, total: 3 });
  eq(r.base, 190, 'c<0.6 → −5 %');
  eq(r.change?.why, 'down', 'a drop is logged');
  r = nextBase({ ...base, correct: 0, total: 0 });
  eq(r.base, 190, 'no answers counts as nothing understood');

  // once a day, each way
  const upToday = [{ day: today, from: 196, to: 200, why: 'up' }];
  r = nextBase({ ...base, changes: upToday, correct: 3, total: 3 });
  eq(`${r.base}/${r.verdict}`, '200/day_limit', 'second rise on one day refused');
  r = nextBase({ ...base, changes: upToday, correct: 0, total: 3 });
  eq(r.base, 190, 'a drop is still allowed after a rise the same day');
  const downToday = [{ day: today, from: 210, to: 200, why: 'down' }];
  r = nextBase({ ...base, changes: downToday, correct: 0, total: 3 });
  eq(`${r.base}/${r.verdict}`, '200/day_limit', 'second drop on one day refused');
  r = nextBase({ ...base, changes: [{ day: today, from: 210, to: 200, why: 'break' }], correct: 0, total: 3 });
  eq(r.verdict, 'day_limit', 'a break drop counts as the day’s drop');
  r = nextBase({ ...base, changes: downToday, correct: 3, total: 3 });
  eq(r.base, 204, 'a rise is still allowed after a drop the same day');
  r = nextBase({ ...base, changes: [{ day: '2026-10-20', from: 196, to: 200, why: 'up' }], correct: 3, total: 3 });
  eq(r.base, 204, 'yesterday’s rise does not block today');

  // the rolling week: ups since 2026-10-15 add up to at most +5 % of where they started
  const week = [
    { day: '2026-10-15', from: 200, to: 204, why: 'up' },
    { day: '2026-10-17', from: 204, to: 208, why: 'up' },
  ];
  r = nextBase({ ...base, base: 208, changes: week, correct: 3, total: 3 });
  eq(`${r.base}/${r.verdict}`, '210/week_limit', 'the week cap trims a rise to what is left (+10 of 200)');
  r = nextBase({ ...base, base: 210, changes: [...week, { day: '2026-10-19', from: 208, to: 210, why: 'up' }], correct: 3, total: 3 });
  eq(`${r.base}/${r.verdict}`, '210/week_limit', 'a spent week cap refuses the rise');
  r = nextBase({ ...base, base: 208, changes: [{ day: '2026-10-14', from: 200, to: 208, why: 'up' }], correct: 3, total: 3 });
  eq(r.base, 212, 'a rise seven days ago has left the window');
  r = nextBase({ ...base, base: 208, changes: [{ day: '2026-10-16', from: 300, to: 208, why: 'manual' }], correct: 3, total: 3 });
  eq(r.base, 212, 'manual changes do not count against the week cap');

  // range
  r = nextBase({ ...base, base: 499, correct: 3, total: 3 });
  eq(r.base, 500, 'a rise stops at max');
  r = nextBase({ ...base, base: 500, correct: 3, total: 3 });
  eq(`${r.base}/${r.verdict}`, '500/hold', 'at max a rise is a hold');
  r = nextBase({ ...base, base: 20, correct: 0, total: 3 });
  eq(`${r.base}/${r.verdict}`, '20/hold', 'at the floor a drop is a hold');
  r = nextBase({ ...base, base: 21, correct: 0, total: 3 });
  eq(r.base, 20, 'a drop stops at 20');
  r = nextBase({ ...base, base: 900, correct: 2, total: 3 });
  eq(r.base, 500, 'a base above max is pulled into range');
  eq(clampBase(5, 500), 20, 'clamp floor');
  eq(clampBase(123.6, 500), 124, 'clamp rounds');

  // a break of more than three days
  const now = Date.UTC(2026, 9, 21, 12);
  const b0 = { base: 200, max: 500, now, breakFor: null, changes: [] };
  eq(breakBase({ ...b0, lastAt: null }), null, 'no history, no break');
  eq(breakBase({ ...b0, lastAt: now - BREAK_MS }), null, 'exactly three days is not a break');
  r = breakBase({ ...b0, lastAt: now - BREAK_MS - 1 });
  eq(r?.base, 190, 'more than three days → −5 %');
  eq(r?.change?.why, 'break', 'a break is logged as such');
  eq(breakBase({ ...b0, lastAt: now - 5 * 86_400_000, breakFor: now - 5 * 86_400_000 }), null, 'a break applies once');
  eq(breakBase({ ...b0, lastAt: now - 5 * 86_400_000, changes: [{ day: dayKey(now), from: 210, to: 200, why: 'down' }] }), null,
    'no break drop on a day that already dropped');
  eq(breakBase({ ...b0, base: 20, lastAt: now - 5 * 86_400_000 })?.change ?? null, null, 'a break at the floor moves nothing');

  // calibration
  eq(calibratedBase(200, 3, 3, 500), 180, 'calibration: 90 % of measured');
  eq(calibratedBase(200, 2, 3, 500), 180, 'calibration: 2 of 3 still 90 %');
  eq(calibratedBase(200, 1, 3, 500), 160, 'calibration: under 2 of 3 → 80 %');
  eq(calibratedBase(900, 3, 3, 320), 320, 'calibration respects max');

  eq(daysBetween('2026-10-15', '2026-10-21'), 6, 'calendar days');
  eq(daysBetween('2026-03-28', '2026-03-30'), 2, 'calendar days across a DST change');
}

// ---- library -----------------------------------------------------------------------------

{
  const ids = new Set();
  for (const x of LIBRARY) {
    ok(/^[a-z0-9_-]{1,40}$/.test(x.id), `${x.id}: id format`);
    ok(!ids.has(x.id), `${x.id}: unique`);
    ids.add(x.id);
    const n = tokenize(x.body, x.lang).length;
    const [lo, hi] = LEVEL_WORDS[x.level];
    ok(n >= lo && n <= hi, `${x.id}: ${n} words, level ${x.level} wants ${lo}–${hi}`);
    eq(x.questions.length, 3, `${x.id}: three questions`);
    for (const q of x.questions) {
      ok(q.options.length === 3 && new Set(q.options).size === 3, `${x.id}: three distinct options`);
      ok([0, 1, 2].includes(q.answer), `${x.id}: answer index`);
    }
  }
  for (const lang of ['ru', 'en']) {
    for (const level of [1, 2, 3, 4]) {
      eq(LIBRARY.filter((x) => x.lang === lang && x.level === level).length, 4, `${lang} L${level}: four texts`);
    }
  }
  const recent = ['en-l1-cat', 'en-l1-rain', 'en-l1-pancakes'];
  for (let i = 0; i < 20; i++) eq(pickText('en', 1, recent).id, 'en-l1-boat', 'pick avoids the recent texts');
  eq(pickText('en', 1, ['en-l1-boat', 'en-l1-cat', 'en-l1-rain', 'en-l1-pancakes']).id, 'en-l1-pancakes',
    'all recent → the one read longest ago');
  eq(textLangFor('auto', 'uk'), 'ru', 'auto text language for uk');
  eq(textLangFor('auto', 'de'), 'en', 'auto text language for de');
  eq(textLangFor('ru', 'de'), 'ru', 'explicit text language');
}

console.log(`check:reading — ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
