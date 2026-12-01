import { Router, type Request } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q, tx } from '../db/pool.js';
import { LOCK_NS } from '../db/locks.js';
import {
  signToken, authenticate, signEmailToken, verifyEmailToken, ipBucket, isDisposableEmailDomain,
} from '../auth.js';
import { grantCredits, balanceOf, refillIfDue } from '../billing.js';
import { getProfile, audienceFor } from '../memory/profile.js';
import { publicApiUrl, queueMail, renderMail, mailEnabled } from '../mailer.js';
import { log } from '../log.js';

export const authRouter = Router();

const Creds = z.object({
  email: z.email().max(200),
  password: z.string().min(8).max(200),
  /**
   * Which language the letter is written in. Optional and never trusted for anything else:
   * the server knows the address it is writing to, not the person behind it, and the only
   * moment their language is knowable is while they are standing in the app. An unknown or
   * missing tag means English, not silence.
   */
  lang: z.string().max(8).optional(),
});

/** Identical for a wrong password and an unknown email — don't leak who is registered. */
const BAD_CREDS = { error: 'invalid email or password' };

/**
 * A real bcrypt hash of a random string, computed once at boot.
 *
 * The previous version used a hand-written constant that was one character short of a
 * valid hash. bcrypt rejected it instantly, so an unknown email answered in 0.1 ms while a
 * known one took 400 ms — the exact timing oracle the dummy was supposed to prevent, only
 * 4000x louder. Comparing against a real hash costs the same as comparing against a real
 * user's.
 */
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), 12);

const clientIp = (req: Request): string => req.ip ?? 'unknown';

/**
 * Auth rate limiting lives in the database, so it survives a restart and holds across
 * processes. It matters here more than anywhere: every new account is handed free credits,
 * which means a signup costs real money, and bcrypt at cost 12 burns ~0.4s of CPU.
 */
async function throttle(
  req: Request,
  kind: 'register' | 'login' | 'resend' | 'reset' | 'reset_apply' | 'reset_mailbox',
  perHour: number,
  subject?: string,
): Promise<boolean> {
  // Signups are counted per subnet, everything else per address.
  //
  // On IPv6 the address is not the identity — one home line is handed a whole /64 and can
  // walk 18 quintillion of them without leaving their own line, so "3 signups per hour per
  // address" was not a limit at all for anyone on a modern connection. Login and resend stay
  // per address: they hand out no money, and a shared prefix is a whole building of people.
  //
  // `subject` replaces the address entirely, for the one limit that is not about the caller:
  // reset letters are counted per mailbox, because the person being flooded cannot change
  // inboxes while the sender changes networks freely. `kind` keeps the two keyspaces apart,
  // so a mailbox can never spend an address's budget.
  const ip = subject ?? (kind === 'register' ? ipBucket(clientIp(req)) : clientIp(req));

  // Count and insert under a lock on this address.
  //
  // As two plain statements this was a textbook check-then-act race: N parallel requests all
  // read the same count, all found it below the limit, and all inserted. The signup limit —
  // the only thing between a stranger and an unlimited supply of $0.20 accounts — could be
  // walked past by firing the requests at once instead of in sequence.
  //
  // Folding it into a single `INSERT ... SELECT ... WHERE (count) < n` is NOT enough, which
  // is the trap here: under READ COMMITTED each statement takes its own snapshot, and
  // neither sees the other's uncommitted row, so both still insert. The lock is what makes
  // the read and the write one indivisible step. It is per-address, so unrelated users
  // never wait on each other.
  return tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [LOCK_NS.authIp, ip]);
    const r = await c.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM auth_attempts
        WHERE ip = $1 AND kind = $2 AND created_at > now() - interval '1 hour'`,
      [ip, kind],
    );
    if ((r.rows[0]?.c ?? 0) >= perHour) return false;
    await c.query('INSERT INTO auth_attempts(ip, kind) VALUES($1,$2)', [ip, kind]);
    return true;
  });
}

authRouter.post('/auth/register', async (req, res) => {
  if (!(await throttle(req, 'register', config.auth.registersPerHourPerIp))) {
    res.status(429).json({ error: 'too many signups from this address, try later' });
    return;
  }

  const p = Creds.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'email and a password of at least 8 characters are required' });
    return;
  }
  const email = p.data.email.trim().toLowerCase();

  // A mailbox that expires in ten minutes is not an account, it is a coupon. Checked before
  // the hash, because bcrypt at cost 12 is 0.4s of CPU we should not spend on a refusal.
  if (isDisposableEmailDomain(email)) {
    // the `code` is what a client can localise; the sentence is for logs and for curl, like
    // every other error here — see the status-to-key mapping in tomi-app/src/ai/backend.ts
    res.status(400).json({
      error: 'this email provider is not accepted — please sign up with a permanent address',
      code: 'disposable_email',
    });
    return;
  }

  // One statement, and no separate existence check.
  //
  // Two reasons. The check-then-insert pair raced: two parallel signups for the same
  // address both found nothing and the second died on the unique index as a 500 instead of
  // a clean refusal. And answering "this email is already registered" confirms to anyone
  // asking whether a given person has an account here — the login path goes to some length
  // to avoid exactly that, so volunteering it one endpoint over made the effort pointless.
  //
  // The conflict is arbitrated on the *normalised* address (migration 015): `user+1@`,
  // `user+2@` and `u.s.e.r@gmail.com` are one mailbox, and were three accounts with three
  // bonuses. `email` still holds the address as given — that is what mail is sent to, and a
  // stripped alias is not guaranteed to reach the same inbox. Naming `email` as the arbiter
  // instead would be equivalent but weaker: equal addresses always normalise equal, so the
  // normalised index catches everything the plain one would.
  const hash = await bcrypt.hash(p.data.password, 12);
  const u = await one<{ id: number; email: string; email_normalized: string; role: 'user'; token_version: number }>(
    `INSERT INTO users (email, pass) VALUES ($1, $2)
     ON CONFLICT (email_normalized) DO NOTHING
     RETURNING id, email, email_normalized, role, token_version`,
    [email, hash],
  );
  if (!u) {
    // deliberately indistinguishable from a fresh signup that has to be confirmed
    res.status(202).json({ pending: true });
    return;
  }

  if (mailEnabled()) {
    // the bonus waits for the click — an unconfirmed mailbox must not be a coupon printer.
    // The account itself works: sign in, look around; spending is gated by requireConfirmed.
    await sendConfirmMail(u.id, email, p.data.lang);
  } else {
    // No relay, so nobody could ever click: confirmed on the spot, because an account left
    // pending forever is worse than one confirmed by default, and `requireConfirmed` stands
    // down without a host anyway (see auth.ts) — leaving the column null would only make the
    // row disagree with the gate.
    await q('UPDATE users SET email_confirmed_at = now() WHERE id = $1', [u.id]);

    // **The bonus is the one thing that does not follow.** Production used to be unable to
    // reach this branch at all: config refused to boot without mail settings. That check is
    // now a warning, because it was taking the whole product down over an unconfigured
    // feature — but the reason it existed has not gone anywhere. Real money on an address
    // nobody has to read is a coupon printer, and the printer runs at whatever rate somebody
    // can type addresses. So the site runs, signups work, and the free credits wait for a
    // relay. `MAIL_WARNING` says exactly this, in the log at boot and in the admin console.
    if (!config.isProd) {
      await claimSignupBonus(u.id, u.email_normalized);
      await refillIfDue(u.id);
    }
  }

  res.json({ token: signToken(u), ...(await publicMe(u.id)) });
});

/**
 * The signup bonus, once per mailbox rather than once per account.
 *
 * `signup_bonuses` is keyed by the normalised address and outlives the user row on purpose,
 * so deleting an account and signing up again is not a second $0.20. The INSERT *is* the
 * claim: two parallel confirmations of the same address race on the primary key and exactly
 * one of them comes back with a row.
 *
 * Claiming before granting is the deliberate order. A process that dies in between loses one
 * bonus; the other order pays two, and money that leaks is worse than money that is late.
 */
async function claimSignupBonus(userId: number, emailNormalized: string): Promise<void> {
  const claimed = await one<{ email_normalized: string }>(
    `INSERT INTO signup_bonuses (email_normalized, first_user_id) VALUES ($1, $2)
     ON CONFLICT (email_normalized) DO NOTHING
     RETURNING email_normalized`,
    [emailNormalized, userId],
  );
  if (!claimed) {
    // not an error: a returning mailbox is exactly what this table is for
    log.info('signup bonus already claimed for this mailbox', { user: userId });
    return;
  }
  await grantCredits({ userId, micros: config.signupBonusMicros, reason: 'signup' });
}

/**
 * The confirmation letter, in the reader's language when the app told us what it is.
 *
 * The link points at the API and not at the app: clicking it must *do* something (confirm,
 * pay the bonus) and then hand the reader back to the app, which is what the redirect at
 * the end of /auth/confirm is for.
 */
async function sendConfirmMail(userId: number, email: string, lang?: string): Promise<void> {
  const link = `${publicApiUrl()}/api/auth/confirm?token=${signEmailToken(userId)}`;
  const letter = renderMail('confirm', lang, link);
  await queueMail(email, letter.subject, letter.text);
}

/**
 * What a clicked link proves, and everything that follows from it.
 *
 * Reaching a link we mailed to an address is the proof that somebody reads that mailbox —
 * the whole reason the bonus waits. Idempotent on purpose: mail clients prefetch links,
 * people click twice, and neither should error out or pay twice. The WHERE clause is the
 * gate, so exactly one of any number of concurrent clicks sees a row.
 *
 * A password reset link proves precisely the same thing, so it lands here too. Without
 * that, someone who signed up, never confirmed and forgot their password would recover the
 * account and still be locked out of spending, with the bonus stranded forever.
 */
async function confirmMailbox(userId: number): Promise<void> {
  const fresh = await one<{ id: number; email_normalized: string }>(
    `UPDATE users SET email_confirmed_at = now()
      WHERE id = $1 AND email_confirmed_at IS NULL RETURNING id, email_normalized`,
    [userId],
  );
  if (!fresh) return;
  await claimSignupBonus(userId, fresh.email_normalized);
  await refillIfDue(userId);
  log.info('email confirmed', { user: userId });
}

authRouter.get('/auth/confirm', async (req, res) => {
  const userId = verifyEmailToken(String(req.query.token ?? ''));
  if (!userId) {
    res.status(400).json({ error: 'this confirmation link is invalid or has expired' });
    return;
  }

  await confirmMailbox(userId);

  // Land the person back in the app, not on a JSON blob.
  //
  // The target is PUBLIC_APP_URL and nothing else. Reading it off the CORS list looked
  // harmless and was not: CORS_ORIGINS is not passed to the backend in production, so the
  // "first origin" was the localhost default, and the first person to ever click a
  // confirmation link would have been sent to their own machine.
  res.redirect(`${config.publicAppUrl}/?confirmed=1`);
});

authRouter.post('/auth/confirm/resend', authenticate, async (req, res) => {
  // its own bucket, tighter than login: each resend is an outbound email someone pays for
  if (!(await throttle(req, 'resend', 3))) {
    res.status(429).json({ error: 'too many resend requests, try later' });
    return;
  }
  if (req.user!.confirmed || !mailEnabled()) {
    res.json({ ok: true, already: true });
    return;
  }
  // a resend with no body is still a resend — the language is a nicety, not a requirement
  const asked = z.object({ lang: z.string().max(8).optional() }).safeParse(req.body);
  await sendConfirmMail(req.user!.id, req.user!.email, asked.success ? asked.data.lang : undefined);
  res.json({ ok: true });
});

authRouter.post('/auth/login', async (req, res) => {
  if (!(await throttle(req, 'login', config.auth.loginsPerHourPerIp))) {
    res.status(429).json({ error: 'too many attempts from this address, try later' });
    return;
  }

  const p = Creds.safeParse(req.body);
  if (!p.success) {
    // still pay the bcrypt cost, so a malformed body isn't a fast "no such user" probe
    await bcrypt.compare('x', DUMMY_HASH);
    res.status(401).json(BAD_CREDS);
    return;
  }
  const email = p.data.email.toLowerCase();

  const u = await one<{
    id: number; email: string; pass: string; role: 'user' | 'admin'; disabled: boolean; token_version: number;
  }>('SELECT id, email, pass, role, disabled, token_version FROM users WHERE email = $1', [email]);

  const ok = await bcrypt.compare(p.data.password, u?.pass ?? DUMMY_HASH);

  if (!u || !ok) {
    res.status(401).json(BAD_CREDS);
    return;
  }
  if (u.disabled) {
    res.status(403).json({ error: 'account disabled' });
    return;
  }

  await q('UPDATE users SET last_seen_at = now() WHERE id = $1', [u.id]);
  await refillIfDue(u.id);
  res.json({ token: signToken(u), ...(await publicMe(u.id)) });
});

authRouter.get('/me', authenticate, async (req, res) => {
  await refillIfDue(req.user!.id); // the month may have turned over since the last chat
  res.json(await publicMe(req.user!.id));
});

authRouter.patch('/me', authenticate, async (req, res) => {
  const p = z.object({ memory_mode: z.enum(['full', 'summary', 'important', 'off']) }).safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'memory_mode: full | summary | important | off' });
    return;
  }
  await q('UPDATE users SET memory_mode = $1 WHERE id = $2', [p.data.memory_mode, req.user!.id]);
  res.json(await publicMe(req.user!.id));
});

authRouter.post('/auth/password', authenticate, async (req, res) => {
  if (!(await throttle(req, 'login', config.auth.loginsPerHourPerIp))) {
    res.status(429).json({ error: 'too many attempts, try later' });
    return;
  }
  const p = z.object({ current: z.string(), next: z.string().min(8).max(200) }).safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'current password and a new one of at least 8 characters are required' });
    return;
  }
  const u = await one<{ pass: string }>('SELECT pass FROM users WHERE id = $1', [req.user!.id]);
  if (!u || !(await bcrypt.compare(p.data.current, u.pass))) {
    res.status(401).json({ error: 'current password is wrong' });
    return;
  }
  // bumping token_version kills every existing token, including any an attacker holds
  await q('UPDATE users SET pass = $1, token_version = token_version + 1 WHERE id = $2', [
    await bcrypt.hash(p.data.next, 12),
    req.user!.id,
  ]);
  res.json({ ok: true, reauth: true });
});

/* --------------------------------------------------- forgotten passwords */

/**
 * A reset link is a signed token, not a row in a table of outstanding ones.
 *
 * It carries the account's `token_version`, which already exists and already increments on
 * every password change — so the link stops working the moment it is used, and so does any
 * older link, and so does one issued before the owner changed their password by hand. That
 * is a one-shot fuse for free, with nothing to expire or clean up.
 *
 * `purpose` keeps it disjoint from the other two things this secret signs: a session token
 * cannot reset a password, a reset link cannot confirm an email or authenticate a request.
 *
 * An hour, because this token *is* a password until it is spent, and it sits in a mailbox
 * the whole time.
 */
const RESET_TOKEN_TTL = '1h';

function signResetToken(userId: number, tokenVersion: number): string {
  return jwt.sign({ purpose: 'password-reset', tv: tokenVersion }, config.jwtSecret, {
    subject: String(userId),
    expiresIn: RESET_TOKEN_TTL,
  });
}

function verifyResetToken(token: string): { id: number; tv: number } | null {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as {
      purpose?: string; sub?: string; tv?: unknown;
    };
    if (p.purpose !== 'password-reset' || !p.sub || typeof p.tv !== 'number') return null;
    const id = Number(p.sub);
    return Number.isInteger(id) && id > 0 ? { id, tv: p.tv } : null;
  } catch {
    return null;
  }
}

/**
 * "I forgot my password" — the asking half.
 *
 * Until now a forgotten password was the end of the account: /auth/password wants the
 * current one, and signing up again on the same address is refused (deliberately, and
 * silently), so the balance and everything the bot remembered were simply gone.
 *
 * The answer is byte-for-byte the same whether or not the address has an account here. An
 * unauthenticated endpoint that says "no such user" is a free membership list, and the
 * login path already goes to real trouble to avoid being one. Everything that differs —
 * the letter, the per-mailbox limit, the silent refusal for a disabled account — happens
 * behind that identical answer.
 */
authRouter.post('/auth/password/forgot', async (req, res) => {
  if (!(await throttle(req, 'reset', config.auth.resetsPerHourPerIp))) {
    res.status(429).json({ error: 'too many requests from this address, try later' });
    return;
  }

  const p = z.object({
    email: z.email().max(200),
    lang: z.string().max(8).optional(),
  }).safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'a valid email address is required' });
    return;
  }

  // Matched on the normalised address, and the letter goes to the address on the account.
  //
  // Somebody who signed up as `Ann.B+tomi@gmail.com` will type `annb@gmail.com` a year
  // later and be just as locked out. Sending to what they typed instead would let the shape
  // of the address decide which mailbox receives a link into the account.
  const u = await one<{ id: number; email: string; email_normalized: string; disabled: boolean; token_version: number }>(
    `SELECT id, email, email_normalized, disabled, token_version
       FROM users WHERE email_normalized = normalize_email($1)`,
    [p.data.email],
  );

  // A disabled account gets nothing: a new password would not let anyone in anyway, and
  // saying so out loud is the one distinguishable answer this endpoint must not give.
  if (u && !u.disabled &&
      await throttle(req, 'reset_mailbox', config.auth.resetsPerHourPerMailbox, u.email_normalized)) {
    // The link lands on the app, not on the API: choosing a new password needs a form, and
    // this process only speaks JSON. In the fragment rather than the query, because a
    // fragment is never sent to a server — not to ours, not in a Referer to anyone else's —
    // and this token is a password.
    const link = `${config.publicAppUrl}/#reset=${signResetToken(u.id, u.token_version)}`;
    const letter = renderMail('reset', p.data.lang, link);
    await queueMail(u.email, letter.subject, letter.text);
    log.info('password reset requested', { user: u.id });
  }

  res.json({ ok: true });
});

/**
 * ...and the spending half: the link, plus the new password.
 *
 * The token_version in the WHERE clause is what makes a link single-use. Two people racing
 * the same link, or one impatient person double-submitting, both come down to one UPDATE
 * winning and the rest matching no row — which reads back as an expired link, because by
 * then it is one.
 */
authRouter.post('/auth/password/reset', async (req, res) => {
  // Its own bucket, sized like login rather than like the request half. Asking for letters
  // is what needs to be rare; submitting the form is not, and sharing one small counter
  // with the request half meant a slow inbox plus a mistyped password could lock somebody
  // out of the recovery they had already been granted. Nothing here happens without a valid
  // signed token, so the ceiling only has to bound the bcrypt behind it.
  if (!(await throttle(req, 'reset_apply', config.auth.loginsPerHourPerIp))) {
    res.status(429).json({ error: 'too many attempts from this address, try later' });
    return;
  }

  const p = z.object({
    token: z.string().min(1).max(4000),
    password: z.string().min(8).max(200),
  }).safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'a reset token and a password of at least 8 characters are required' });
    return;
  }

  const t = verifyResetToken(p.data.token);
  if (!t) {
    res.status(400).json({ error: 'this reset link is invalid or has expired', code: 'reset_invalid' });
    return;
  }

  const hash = await bcrypt.hash(p.data.password, 12);
  const updated = await one<{ id: number }>(
    `UPDATE users SET pass = $1, token_version = token_version + 1
      WHERE id = $2 AND token_version = $3 AND NOT disabled
      RETURNING id`,
    [hash, t.id, t.tv],
  );
  if (!updated) {
    res.status(400).json({ error: 'this reset link is invalid or has expired', code: 'reset_invalid' });
    return;
  }

  // The click proved the mailbox, so an account still waiting on confirmation is confirmed
  // here — and collects the signup bonus if this mailbox has never received one.
  await confirmMailbox(t.id);
  log.info('password reset', { user: t.id });

  // No session is handed out. A link out of an inbox is enough to choose a password; it
  // should not also be enough to *be* the person, and signing in with the new password is
  // one step the client already knows how to do.
  res.json({ ok: true, reauth: true });
});

/** Everything the client may know about itself. No hash, no internal ids. */
async function publicMe(userId: number) {
  const u = await one<{
    id: number; email: string; role: string; memory_mode: string; created_at: string;
    email_confirmed_at: string | null;
  }>(
    `SELECT id, email, role, memory_mode, created_at, email_confirmed_at
       FROM users WHERE id = $1`,
    [userId],
  );

  const b = await balanceOf(userId);
  const spent = await one<{ month_micros: number }>(
    `SELECT COALESCE(sum(cost_micros), 0) AS month_micros FROM usage_events
      WHERE user_id = $1 AND created_at >= date_trunc('month', now())`,
    [userId],
  );

  // Whether the owner switched server speech on; the client falls back to the browser's own.
  const srv = await one<{ tts_on: boolean; stt_on: boolean; next_refill_at: Date }>(
    `SELECT EXISTS (SELECT 1 FROM models WHERE is_default AND enabled AND kind = 'tts') AS tts_on,
            EXISTS (SELECT 1 FROM models WHERE is_default AND enabled AND kind = 'stt') AS stt_on,
            date_trunc('month', now()) + interval '1 month' AS next_refill_at`,
  );

  // Who the client is talking to, so it can adapt too (a child's app hides what a child's
  // Tomi will not talk about). Derived on the server, from the server's profile.
  const audience = audienceFor(await getProfile(userId));

  return {
    ...u,
    audience,
    email_confirmed_at: undefined,
    email_confirmed: u ? u.email_confirmed_at !== null : false,
    unlimited: b.unlimited,
    credits_micros: b.unlimited ? null : b.credits_micros,
    spent_this_month_micros: Number(spent?.month_micros ?? 0),
    // null and 0 differ: an unlimited account has no allowance, an allowance of 0 is spent
    limits: {
      rpm: b.rpm_limit,
      rpd: b.rpd_limit,
      monthly_micros: b.unlimited ? null : b.monthly_credits_micros,
    },
    next_refill_at: (srv?.next_refill_at ?? new Date()).toISOString(),
    server: { tts: srv?.tts_on ?? false, stt: srv?.stt_on ?? false },
  };
}
