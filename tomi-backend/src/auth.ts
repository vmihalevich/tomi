import type { Request, Response, NextFunction } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { one, q } from './db/pool.js';

export interface AuthUser {
  id: number;
  email: string;
  role: 'user' | 'admin';
  /** false only while confirmation is armed (SMTP configured) and this email never clicked its link */
  confirmed: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface Claims {
  id: number;
  email: string;
  role: 'user' | 'admin';
  /** bumped on password change or forced logout; stale tokens die */
  tv: number;
}

/**
 * An admin token gets a much shorter life than a user's.
 *
 * A user's token buys their own credits; an admin's grants credits to anyone, reads every
 * email and changes prices. Both sit in localStorage, where any script injection reaches
 * them — so the one that matters more should be worth less for less time. The role is known
 * right here at signing time, so this costs nothing.
 */
export function signToken(u: { id: number; email: string; role: 'user' | 'admin'; token_version: number }): string {
  const claims: Claims = { id: u.id, email: u.email, role: u.role, tv: u.token_version };
  const ttl = u.role === 'admin' ? config.jwtAdminTtl : config.jwtTtl;
  return jwt.sign(claims, config.jwtSecret, { expiresIn: ttl as any });
}

/**
 * Every request re-reads the user row. It costs one indexed lookup and buys the ability to
 * disable an account, change a role, or invalidate tokens and have it take effect now
 * rather than in 30 days when the JWT happens to expire.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const h = req.headers.authorization ?? '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) {
    res.status(401).json({ error: 'no token' });
    return;
  }

  let claims: Claims;
  try {
    // pin the algorithm: verifying with whatever the token claims is how "alg: none" and
    // RSA-public-key-as-HMAC-secret tricks work. This library refuses both already — the
    // pin is what keeps that true after the next upgrade.
    claims = jwt.verify(t, config.jwtSecret, { algorithms: ['HS256'] }) as Claims;
  } catch {
    res.status(401).json({ error: 'bad token' });
    return;
  }

  const u = await one<{
    id: number; email: string; role: 'user' | 'admin'; disabled: boolean; token_version: number;
    email_confirmed_at: string | null;
  }>(
    'SELECT id, email, role, disabled, token_version, email_confirmed_at FROM users WHERE id = $1',
    [claims.id],
  );
  if (!u) {
    res.status(401).json({ error: 'unknown user' });
    return;
  }
  if (u.disabled) {
    res.status(403).json({ error: 'account disabled' });
    return;
  }
  if (u.token_version !== claims.tv) {
    res.status(401).json({ error: 'token revoked' });
    return;
  }

  req.user = { id: u.id, email: u.email, role: u.role, confirmed: u.email_confirmed_at !== null };

  // "Last seen" used to move only at login. With a token that lives thirty days, somebody
  // who uses the app daily looked inactive after a week, and every "active users" figure in
  // the admin panel was wrong in the same direction. The WHERE clause keeps this to roughly
  // one write per user per five minutes rather than one per request.
  void q(
    `UPDATE users SET last_seen_at = now()
      WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '5 minutes')`,
    [u.id],
  ).catch(() => {
    /* a missed timestamp is not worth failing a request over */
  });

  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') {
    // deliberately identical to a missing route: don't confirm the admin API exists
    res.status(404).json({ error: 'not found' });
    return;
  }
  next();
}

/**
 * Spending waits for the confirmation click — but only while confirmation can happen.
 *
 * The gate follows the same switch as the mail: if SMTP is later unconfigured, nobody can
 * confirm anything anymore, so holding unconfirmed accounts hostage would lock them out
 * with no way back. Reading and signing in stay open either way; what an unconfirmed
 * account cannot do is spend money.
 */
export function requireConfirmed(req: Request, res: Response, next: NextFunction): void {
  if (!req.user?.confirmed && Boolean(process.env.SMTP_HOST?.trim())) {
    res.status(403).json({ error: 'confirm your email to continue', code: 'email_unconfirmed' });
    return;
  }
  next();
}

/**
 * A confirmation link is a JWT with a purpose claim, not a table of tokens.
 *
 * The purpose claim is what stops a session token from confirming an email and this token
 * from authenticating a request — same secret, disjoint audiences.
 */
export function signEmailToken(userId: number): string {
  return jwt.sign({ purpose: 'email-confirm' }, config.jwtSecret, {
    subject: String(userId),
    expiresIn: '48h',
  });
}

export function verifyEmailToken(token: string): number | null {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as {
      purpose?: string; sub?: string;
    };
    if (p.purpose !== 'email-confirm' || !p.sub) return null;
    const id = Number(p.sub);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * Who a signup limit is counted against.
 *
 * "Three per hour per address" is a real cost on IPv4, where an address is scarce. On IPv6
 * it is nothing at all: a home connection is handed a /64, which is 18 quintillion
 * addresses, and walking the low half of one's own prefix defeats the limit without so much
 * as a proxy. The routable unit a provider actually hands to one line is the /64, so
 * that is the unit the limit counts.
 *
 * The address itself still comes from `req.ip`, which respects config.trustProxyHops —
 * parsing X-Forwarded-For here instead would let a client pick its own subnet.
 */
export function ipBucket(ip: string): string {
  const addr = ip.trim().toLowerCase();
  // an IPv4 client arriving on a dual-stack socket: ::ffff:1.2.3.4
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr);
  if (mapped) return mapped[1];
  if (!addr.includes(':')) return addr;

  const groups = expandV6(addr.split('%')[0]); // %eth0 — link-local scope id
  // anything unparseable falls back to the whole address: narrower than intended is safe,
  // wider is not
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : addr;
}

/** The eight groups of an IPv6 address, zero-padded, or null if this is not one. */
function expandV6(addr: string): string[] | null {
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : null;

  // `Array(negative)` throws, and this runs on a header a stranger controls
  const fill = 8 - head.length - (tail?.length ?? 0);
  if (tail !== null && fill < 0) return null;

  const groups = tail === null ? head : [...head, ...Array(fill).fill('0'), ...tail];
  // a trailing dotted quad (2001:db8::1.2.3.4) is legal and rare — not worth a second
  // parser, and the fallback above keeps it counted per address
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.padStart(4, '0'));
}

/**
 * Mailboxes that exist to be thrown away.
 *
 * Deliberately a short, hand-kept list of the big public ones rather than a dependency or a
 * lookup service: the point is to make farming the signup bonus cost something, not to win
 * an arms race we cannot win. A determined person will always find a domain that is not on
 * this list; the casual "open a tab, copy an address, claim $0.20, repeat" loop is what
 * these few dozen domains close.
 */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com', '1secmail.com', 'anonbox.net', 'burnermail.io', 'discard.email',
  'dispostable.com', 'dropmail.me', 'emailondeck.com', 'fakeinbox.com', 'getairmail.com',
  'getnada.com', 'grr.la', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org',
  'harakirimail.com', 'inboxkitten.com', 'mail.tm', 'mail7.io', 'maildrop.cc',
  'mailinator.com', 'mailnesia.com', 'minuteinbox.com', 'moakt.com', 'mohmal.com',
  'mytemp.email', 'nada.email', 'sharklasers.com', 'spam4.me', 'spambox.us',
  'temp-mail.io', 'temp-mail.org', 'tempmail.com', 'tempmail.net', 'tempmailo.com',
  'tempr.email', 'throwawaymail.com', 'trashmail.com', 'trashmail.de', 'yopmail.com',
  'yopmail.fr', 'yopmail.net',
]);

/** Matches the domain and every parent of it, so a per-user subdomain does not walk past. */
export function isDisposableEmailDomain(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase();
  if (!domain) return false;
  const labels = domain.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    if (DISPOSABLE_EMAIL_DOMAINS.has(labels.slice(i).join('.'))) return true;
  }
  return false;
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** True when the request carries the edge's secret, i.e. the owner signed in with a passkey. */
export function fromEdge(req: Request): boolean {
  const secret = config.edgeToken;
  const given = req.headers['x-nw-edge'];
  if (secret.length < 32 || typeof given !== 'string') return false;
  return timingSafeEqual(digest(given), digest(secret));
}

/**
 * An ordinary admin token for the edge's admin account. Everything after it is the normal
 * JWT path, so audit rows name a real user and revocation still works.
 */
export async function edgeToken(req: Request, res: Response): Promise<void> {
  if (!fromEdge(req) || !config.edgeAdminEmail) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  const u = await one<{ id: number; email: string; role: 'user' | 'admin'; token_version: number }>(
    `SELECT id, email, role, token_version FROM users WHERE email = $1 AND role = 'admin' AND NOT disabled`,
    [config.edgeAdminEmail],
  );
  if (!u) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  res.set('Cache-Control', 'no-store').json({ token: signToken(u) });
}
