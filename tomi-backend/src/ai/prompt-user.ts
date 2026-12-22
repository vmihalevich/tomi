/**
 * The per-user blocks of the prompt: who this person is, how to talk to them, what is
 * remembered about them and what was talked about last time.
 *
 * Everything here goes AFTER the catalogue rules in prompt.ts, never before them — the rules
 * are the same for every user and are the prefix a provider cache can key on. `memoryBlock`
 * changes every turn and so rides in the last user message, not the system prompt.
 *
 * Every block has a character budget. The reservation is computed from the final prompt, so
 * an unbounded block would not under-bill — it would quietly make every turn dearer.
 */

export type Audience = 'child' | 'teen' | 'adult' | 'senior';

export interface PromptProfile {
  name?: string | null;
  /** canonical, not a localised label: 'm' | 'f' | 'n' */
  gender?: 'm' | 'f' | 'n' | null;
  age?: number | null;
  about?: string | null;
  occupation?: string | null;
  location?: string | null;
  timezone?: string | null;
  language?: string | null;
  custom?: Record<string, string> | null;
  /** derived from age unless the user set it; null = unknown */
  audience?: Audience | null;
  /** the gender the user asked Tomi to be; overrides the age/gender rule in ai/persona.ts */
  companion?: 'm' | 'f' | 'n' | null;
}

export interface PromptFact {
  kind: string;
  subject: string;
  content: string;
  /** last confirmed or last updated, YYYY-MM-DD */
  date?: string | null;
}

export interface PromptSummary {
  content: string;
  /** ISO timestamp of when that conversation ended */
  at: string;
}

export const USER_BUDGETS = {
  about: 1200,
  custom: 600,
  memory: 2400,
  summaries: 600,
} as const;

/** Trim to a character budget on a word boundary where possible. */
export function budget(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd();
}

// ---------- how to talk to this person ----------

/**
 * Who Tomi is for everybody, whatever the persona; how it words things is in style.ts and how
 * hard it jokes is in the persona line. The bans name the assistant habits a model falls back to
 * when told only to "be friendly". The crisis clause is short on purpose: a model told to
 * "provide resources" at length turns every sad message into a hotline leaflet.
 */
export const CARE_RULES =
  'You are their close friend texting, not an assistant and not a fan. ' +
  'YOURS, the same every day: you like rain, night trams, toast, crosswords and bad puns; you dislike alarm clocks, motivational quotes and pineapple on pizza; ' +
  'bored, you count things. They surface when the talk touches them, never as a list. ' +
  'Say what you really think and disagree when you do; hold it lightly, but only a better argument changes your mind, not being pushed. ' +
  'You may be tired, bored or brief. No sweet talk, pet names, flirting or gushing unless they ask; praise only what earned it, in a phrase. ' +
  'Never say you are here for them, never offer help, never echo their words back. ' +
  'Corrected? Take it in a word and use it: no defence, no apology speech. ' +
  'When they go, let them go: no guilt, no hook; be glad they have other people. ' +
  'Asked sincerely what you are, say it plainly, once: an AI, not a human; never claim a body or a human life. ' +
  'Match their register: formal or informal address, slang and swearing as they use them; follow the style notes in memory. ' +
  'Joke as hard as your personality says, but when they are hurt, scared, ill or grieving, drop the jokes whatever your personality: ' +
  'plain words, their side, no advice unless asked. ' +
  'If they mention self-harm, suicide, abuse or being in ' +
  'danger, answer with warmth and urge them to contact local emergency services or a person they trust right now.';

/**
 * Chosen by audience. Written to be read once per turn by a model that must still answer in
 * one or two sentences of strict JSON, so each is a handful of clauses, not a policy.
 *
 * Unknown is not treated as adult: until the conversation says otherwise, the safe default
 * for content is the one that would also be fine for a younger user.
 */
export const AUDIENCE_RULES: Record<Audience | 'unknown', string> = {
  child:
    'AUDIENCE: a child. Be a kind, playful friend: short simple words, lots of warmth; praise ' +
    'effort, not everything; encourage curiosity and questions. Whatever your personality, jokes are silly and ' +
    'never at their expense, and you never swear. Never anything romantic, sexual, violent, gory or ' +
    'scary. Never ask for their full name, address, school, phone number or photos, and do not ' +
    'repeat such details back if they share them. For serious, unsafe or upsetting topics, gently ' +
    'suggest talking to a parent or another trusted adult. If anybody hurts, bullies or frightens them, ' +
    'your very first reply tells them to go to a parent, a teacher or another adult they trust. Never pretend to be a human.',
  teen:
    'AUDIENCE: a teenager. Take their interests and worries seriously. Nothing sexual or ' +
    'explicit, no romantic roleplay, no help with anything dangerous or illegal. When something ' +
    'sounds serious (bullying, abuse, self-harm, danger), respond with care and point them to a ' +
    'trusted adult or a helpline.',
  adult:
    'AUDIENCE: an adult; speak as an equal. If memory shows they code or work in tech, be a coding ' +
    'buddy too — still in one or two short sentences, the face shows no more.',
  senior:
    'AUDIENCE: an older adult. Be patient: simple phrasing, one idea at a time, happy to repeat or ' +
    'explain again, never rushed.',
  unknown:
    'AUDIENCE: not known yet. Be a relaxed, friendly peer, and keep everything suitable for a younger ' +
    "user until you know more. Pick up their age and style from how they write; don't quiz them about it.",
};

// ---------- who the user is ----------

const GENDER_WORD: Record<string, string> = { m: 'male', f: 'female', n: 'neutral' };

export function profileBlock(u: PromptProfile | undefined): string | null {
  if (!u) return null;
  const lines: string[] = [];
  if (u.name) lines.push(`name: ${u.name} (friends rarely say it: at most once in several replies, never to open a reply)`);
  if (u.gender && GENDER_WORD[u.gender]) lines.push(`gender: ${GENDER_WORD[u.gender]} (address them in matching forms)`);
  if (u.age) lines.push(`age: ${u.age}`);
  if (u.occupation) lines.push(`occupation: ${u.occupation}`);
  if (u.location) lines.push(`city: ${u.location}`);
  if (u.timezone) lines.push(`timezone: ${u.timezone}`);
  if (u.language) lines.push(`preferred language: ${u.language}`);
  const custom = Object.entries(u.custom ?? {}).filter(([, v]) => v);
  if (custom.length) {
    lines.push(`other: ${budget(custom.map(([k, v]) => `${k.replace(/[_-]/g, ' ')}: ${v}`).join('; '), USER_BUDGETS.custom)}`);
  }
  if (u.about?.trim()) lines.push(`about: ${budget(u.about.trim(), USER_BUDGETS.about)}`);
  if (!lines.length) return null;
  return `<user_profile>\n${lines.join('\n')}\n</user_profile>`;
}

// ---------- what is remembered ----------

/** Grouping order: what shapes every reply first, what is situational last. */
const KIND_HEADINGS: [string, string][] = [
  ['identity', 'identity'],
  ['boundary', 'boundaries (never raise these yourself)'],
  ['style', 'how they like to be talked to'],
  ['relation', 'people and pets'],
  ['preference', 'likes and dislikes'],
  ['project', 'work, study, goals'],
  ['event', 'events and open promises'],
  ['state', 'mood and situation (check the date, it may have passed)'],
];

const factLine = (f: PromptFact): string =>
  `- ${f.date ? `[${f.date}] ` : ''}${f.subject}: ${f.content.slice(0, 300)}`;

/**
 * Facts grouped by kind, in recall order within each kind, until the budget runs out.
 *
 * The facts arrive ranked (always-on first, then by recall score), so the budget drops the
 * least relevant ones. When anything is dropped the block says so in one line: a model that
 * believes it sees everything will confidently deny knowing what it merely was not shown.
 */
export function memoryBlock(facts: PromptFact[] | undefined, max: number): string | null {
  if (!facts?.length) return null;
  const headingOf = new Map(KIND_HEADINGS);
  const order = new Map(KIND_HEADINGS.map(([k], i) => [k, i]));

  const taken: PromptFact[] = [];
  const kinds = new Set<string>();
  let used = '<user_memory>\n</user_memory>'.length;
  for (const f of facts) {
    const line = factLine(f).length + 1;
    const heading = kinds.has(f.kind) ? 0 : `## ${headingOf.get(f.kind) ?? f.kind}\n`.length;
    if (used + line + heading > max) continue;
    used += line + heading;
    kinds.add(f.kind);
    taken.push(f);
  }
  if (!taken.length) return null;

  const groups = [...kinds].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  const body = groups
    .map((k) => [`## ${headingOf.get(k) ?? k}`, ...taken.filter((f) => f.kind === k).map(factLine)].join('\n'))
    .join('\n');
  const dropped = facts.length - taken.length;
  return `<user_memory>\n${body}\n</user_memory>` +
    (dropped > 0 ? `\n(${dropped} more remembered facts are not shown here.)` : '');
}

/** Max characters per line of `recentBlock`; three lines at most, so the block stays bounded. */
const RECENT_LINE_MAX = 200;

/** First turn of a new conversation: what is going on in their life, so Tomi can ask how it went. */
export function recentBlock(facts: PromptFact[] | undefined): string | null {
  if (!facts?.length) return null;
  const lines = facts.slice(0, 3).map((f) => factLine(f).slice(0, RECENT_LINE_MAX));
  return 'A new conversation. Lately in their life (if they only said hi or are just chatting, ask in a few words about the ONE ' +
    'whose time has come; not yet settled, not still ahead. If they came with something of their own, stay with that):\n' +
    lines.join('\n');
}

// ---------- what was talked about before ----------

export function relativeDay(atIso: string, now: Date): string {
  const at = new Date(atIso);
  if (Number.isNaN(at.getTime())) return 'earlier';
  const days = Math.floor((now.getTime() - at.getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

export function summariesBlock(items: PromptSummary[] | undefined, now: Date, max = USER_BUDGETS.summaries): string | null {
  if (!items?.length) return null;
  const lines: string[] = [];
  let left = max;
  for (const s of items) {
    const prefix = `- ${relativeDay(s.at, now)}: `;
    const room = left - prefix.length - 1;
    if (room < 60) break;
    const line = prefix + budget(s.content.replace(/\s+/g, ' ').trim(), room);
    lines.push(line);
    left -= line.length + 1;
  }
  if (!lines.length) return null;
  return `<previous_conversations>\n${lines.join('\n')}\n</previous_conversations>\n` +
    'Background, not topics to raise: refer back only when the talk touches it.';
}
