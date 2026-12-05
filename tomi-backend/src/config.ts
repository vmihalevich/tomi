import 'dotenv/config';
import { z } from 'zod';

function required(name: string): string {
  const v = process.env[name];
  if (v && v.trim()) return v;
  // Failing at boot is the point. A backend that starts with a default JWT secret is a
  // backend where anyone can mint an admin token.
  throw new Error(`${name} is not set — see .env.example`);
}

/**
 * Numbers from the environment, validated.
 *
 * These all used to be bare `Number(env)`, which turns a typo into NaN — and NaN compares
 * false against everything. `attempts >= NaN` is false, so a misspelled
 * REGISTERS_PER_HOUR_PER_IP did not raise the signup limit, it switched the limit off
 * entirely, silently, in production. A defence that disables itself on a typo is worse than
 * no defence, because nobody goes looking for it. Fail at boot instead.
 */
function num(name: string, def: number, schema: z.ZodNumber = z.number().int().positive()): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const parsed = schema.safeParse(Number(raw));
  if (!parsed.success) {
    throw new Error(`${name}="${raw}" is not a valid setting: ${parsed.error.issues[0]?.message}`);
  }
  return parsed.data;
}

const env = process.env.NODE_ENV ?? 'production';
const isProd = env === 'production';

/**
 * Fail closed. The old rule was "require a secret when NODE_ENV=production", which means a
 * deploy that forgets to set NODE_ENV silently runs on 'dev-only-secret' — and anyone can
 * then sign themselves an admin token. Now the default is production, and a weak secret is
 * only tolerated when someone explicitly says this is development.
 */
function jwtSecret(): string {
  if (isProd) {
    const s = required('JWT_SECRET');
    if (s.length < 32) throw new Error('JWT_SECRET is too short — use at least 32 characters');
    return s;
  }
  return process.env.JWT_SECRET ?? 'dev-only-secret';
}

/**
 * Where the app lives, from the reader's side of the internet.
 *
 * This is the address a confirmation link bounces back to. It used to be "the first CORS
 * origin", whose default is http://localhost:5173 — and CORS_ORIGINS is not passed to the
 * backend in compose.stack.yaml at all. That is a trap with a fuse on it: nothing is wrong
 * until the day SMTP is switched on, and then every confirmed account lands on a localhost
 * that does not exist on the reader's machine. A wrong value here is invisible until it is
 * embarrassing, so production refuses to start without one rather than guessing.
 */
function publicAppUrl(): string {
  const raw = (process.env.PUBLIC_APP_URL ?? '').trim().replace(/\/+$/, '');
  if (raw) {
    if (!/^https?:\/\//.test(raw)) {
      throw new Error(`PUBLIC_APP_URL="${raw}" must be an absolute http(s) URL, e.g. https://tomi.example.com`);
    }
    return raw;
  }
  if (isProd) {
    throw new Error(
      'PUBLIC_APP_URL is not set — email confirmation links land there, and a guessed default ' +
      'would send everyone to localhost. Set it to the app’s public URL; see .env.example',
    );
  }
  return 'http://localhost:5173';
}

export const config = {
  isProd,
  port: num('PORT', 3580),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://tomi:tomi@localhost:5433/tomi',

  jwtSecret: jwtSecret(),
  jwtTtl: process.env.JWT_TTL ?? '30d',
  /** an admin token moves other people's money — it should not outlive a working day */
  jwtAdminTtl: process.env.JWT_ADMIN_TTL ?? '12h',

  /**
   * The edge's passkey sign-in sends `edgeToken` (X-NW-Edge) on tomi-admin once the owner is
   * signed in; /api/edge-token then hands out an admin token for `edgeAdminEmail`, so the
   * panel needs no password. Shorter than 32 characters or unset: off.
   */
  edgeToken: process.env.TOMI_EDGE_TOKEN ?? '',
  edgeAdminEmail: (process.env.TOMI_EDGE_ADMIN_EMAIL ?? '').toLowerCase(),

  /**
   * How many reverse proxies sit in front of this process.
   *
   * Express counts hops from the socket inward and takes the client IP from that position
   * in X-Forwarded-For. Production has two: the edge Caddy that terminates TLS
   * (_infra/Caddyfile) and the per-app Caddy inside tomi-web that proxies /api
   * (tomi-app/deploy/Caddyfile). Each one appends its own peer, so with the old value of 1
   * every request in the world resolved to the edge Caddy's container address — one IP for
   * everyone, which turned "3 signups per hour per address" into "3 signups per hour,
   * total" and let one person lock everybody out of login.
   *
   * Never `true`: that trusts the whole chain, and then the client picks its own IP.
   * Lower this if the internal Caddy is ever removed.
   */
  trustProxyHops: num('TRUST_PROXY_HOPS', isProd ? 2 : 1, z.number().int().min(0).max(8)),

  /** a hung upstream must not hold a connection, a reservation, or a socket forever */
  providerTimeoutMs: num('PROVIDER_TIMEOUT_MS', 60_000),

  /** signups and logins per IP per hour — an account costs real money to create */
  auth: {
    registersPerHourPerIp: num('REGISTERS_PER_HOUR_PER_IP', 3),
    loginsPerHourPerIp: num('LOGINS_PER_HOUR_PER_IP', 30),
    /**
     * Password reset has two buckets, and the second one is the important one.
     *
     * Per address, five an hour is generous for someone who genuinely forgot: a couple of
     * tries, plus room for an office behind one NAT. Per mailbox, three an hour is the cap
     * on how much noise a stranger can put in somebody else's inbox — the per-address limit
     * does nothing against that, because the sender can change networks and the victim
     * cannot change inboxes.
     */
    resetsPerHourPerIp: num('RESETS_PER_HOUR_PER_IP', 5),
    resetsPerHourPerMailbox: num('RESETS_PER_HOUR_PER_MAILBOX', 3),
  },

  /** blanket per-IP ceiling for everything else; auth and billing have their own, tighter */
  rateLimit: {
    windowMs: num('RATE_WINDOW_MS', 60_000),
    maxPerWindow: num('RATE_MAX_PER_WINDOW', 120),
  },

  /** comma-separated origins allowed to call the API; '*' only makes sense in dev */
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  /** the app's own public URL — where a confirmation click lands. Never derived from CORS. */
  publicAppUrl: publicAppUrl(),

  /** provider keys — the whole point of this service is that these never leave it */
  keys: {
    openai: process.env.OPENAI_API_KEY ?? '',
    anthropic: process.env.ANTHROPIC_API_KEY ?? '',
    google: process.env.GOOGLE_API_KEY ?? '',
    xai: process.env.XAI_API_KEY ?? '',
    deepseek: process.env.DEEPSEEK_API_KEY ?? '',
    openrouter: process.env.OPENROUTER_API_KEY ?? '',
    // speech only, and the cheapest of them by a wide margin — see migration 014
    groq: process.env.GROQ_API_KEY ?? '',
    // voice only — the one provider whose API is not OpenAI-shaped; routes/voice.ts
    // speaks its dialect in a dedicated branch
    elevenlabs: process.env.ELEVENLABS_API_KEY ?? '',
  } as Record<string, string>,

  /**
   * Input ceilings. The client composes the system prompt (it holds the emotion and scene
   * catalogues), so the server cannot trust its size — it caps it. Without these, one
   * request with a 500k-character system prompt costs more than a month of normal use.
   */
  limits: {
    maxSystemChars: num('MAX_SYSTEM_CHARS', 8000),
    /** the part of the prompt a client may still contribute once the server builds its own */
    maxClientPromptChars: num('MAX_CLIENT_PROMPT_CHARS', 2000),
    /**
     * The conversation the provider sees: the last MAX_MESSAGES, within MAX_HISTORY_CHARS.
     * Advertised to the client in every chat reply, which sizes its cached window from them;
     * a longer history is trimmed from the oldest end, not refused (ai/history.ts).
     */
    maxMessages: num('MAX_MESSAGES', 70),
    maxHistoryChars: num('MAX_HISTORY_CHARS', 24000),
    /** abuse ceiling on the request body itself, far above what is ever forwarded */
    maxBodyMessages: num('MAX_BODY_MESSAGES', 200),
    maxMessageChars: num('MAX_MESSAGE_CHARS', 4000),
    maxTotalInputChars: num('MAX_TOTAL_INPUT_CHARS', 40000),
  },

  /** credits granted on signup, on top of the monthly allowance */
  signupBonusMicros: num('SIGNUP_BONUS_MICROS', 200_000), // $0.20

  memory: {
    /** how long a verbatim transcript is kept on the 'full' setting */
    retentionDays: num('MEMORY_RETENTION_DAYS', 90),
    /** quiet for this long and a session is closed, summarised and cleared */
    idleMinutes: num('MEMORY_IDLE_MINUTES', 30),
  },

  /**
   * Outbound mail. Only the port lives here; the host, credentials and sender are read
   * through mailer.ts at call time, so tests can arm and disarm the flow at runtime instead
   * of rebuilding this module.
   */
  smtp: {
    port: num('SMTP_PORT', 587),
  },
} as const;

/**
 * Whether the mail settings this process was given are *self-contradictory*.
 *
 * Confirmation used to arm itself if SMTP_HOST happened to be set, which made "no mailbox
 * required" the *default* configuration: every signup was confirmed on the spot and the
 * bonus — real money — went to whoever typed an address. A defence that switches itself off
 * when nobody configured it defends nothing, and the failure is invisible because
 * everything works.
 *
 * That reasoning is still right, and what changed is only *where the price is paid*. This
 * used to be a fatal error in production, and the cure turned out to be worse than the
 * disease: the migration container reads this module before its first SQL statement, so a
 * missing relay did not disable signups — it stopped `tomi-migrate`, and `depends_on` then
 * held the backend, the web container and the admin console in `created`. The whole product
 * was off the air for two weeks over a feature nobody was using, and the error message sent
 * the reader to `.env.example`, which does not list these keys.
 *
 * So a missing relay is now a **warning** (`mailConfigWarning`) and the signup bonus is
 * withheld instead — see the branch in routes/auth.ts. The money is what the check was
 * protecting; withholding it protects the money without taking the site down with it, and an
 * operator who wants signups to pay again knows exactly which six lines to add.
 *
 * What stays fatal is *half* a configuration: a host with no public URL, a host with no
 * sender, a malformed URL. Those are not "somebody has not got round to it yet", they are a
 * flow that will fail at the moment a person is waiting on it, and each costs one line to
 * fix.
 *
 * Takes the environment as an argument rather than reading it, so the rule can be tested
 * without re-importing a module that reads process.env at load.
 */
export function mailConfigError(env: NodeJS.ProcessEnv): string | null {
  const host = env.SMTP_HOST?.trim() ?? '';
  const apiUrl = (env.PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
  const from = (env.SMTP_FROM ?? '').trim();

  // half a confirmation flow is worse than none: a link that cannot be built is a signup
  // that can never be completed
  if (host && !apiUrl) {
    return 'SMTP_HOST is set but PUBLIC_API_URL is not — confirmation links need the API’s public URL';
  }
  if (apiUrl && !/^https?:\/\//.test(apiUrl)) {
    return `PUBLIC_API_URL="${apiUrl}" must be an absolute http(s) URL, e.g. https://tomi.example.com`;
  }
  // Not defaulted to SMTP_USER any more. With Resend the user is the literal word `resend`,
  // which is not an address — the relay would reject every letter, and the only trace would
  // be five failed attempts on a table nobody watches.
  if (host && !from) {
    return 'SMTP_FROM is not set — mail needs a sender address on a domain the relay has verified';
  }
  return null;
}

/**
 * Production is running without a relay — legal, but it costs something, and the something
 * has to be said out loud in more than one place.
 *
 * Returned rather than thrown (see the note on `mailConfigError`). `server.ts` logs it at
 * boot, the admin console shows it on every load, and `routes/auth.ts` acts on the same
 * condition by withholding the signup bonus. One predicate, three consumers: a warning that
 * only appears in a log line nobody tails is the same as no warning, and a warning that
 * disagrees with what the code actually does is worse than none.
 */
export function mailConfigWarning(env: NodeJS.ProcessEnv, prod: boolean): string | null {
  if (!prod) return null;
  if (env.SMTP_HOST?.trim()) return null;
  return 'SMTP_HOST is not set, so nobody can confirm an email address. The site runs, but the ' +
    'signup bonus is withheld — an unconfirmed mailbox must not be a coupon printer. To turn ' +
    'it back on set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM and PUBLIC_API_URL ' +
    '(Resend: smtp.resend.com, user `resend`, pass = the API key).';
}

const mailProblem = mailConfigError(process.env);
if (mailProblem) throw new Error(mailProblem);

/** Computed once, so the three places that report it cannot answer differently. */
export const MAIL_WARNING = mailConfigWarning(process.env, isProd);

export const PRICE_STALE_DAYS = 30;
