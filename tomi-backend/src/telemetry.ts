import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { q } from './db/pool.js';
import { log } from './log.js';

/**
 * Counting people without identifying them.
 *
 * Two things make this safe to run without a consent banner and without a retention policy
 * for personal data:
 *
 *   * The address is resolved to a country and then thrown away. A country code describes
 *     a population, not a person; an IP address is personal data with all the obligations
 *     that brings, and none of the questions this powers ("where are the users") need it.
 *   * Visitors are counted by a hash of address + user agent salted with a value that
 *     changes at midnight and is never written down. Within a day it separates two people;
 *     across days it links nothing, by construction, because the salt that made yesterday's
 *     hashes no longer exists. This is how Plausible and its peers count uniques, and the
 *     inability to build a profile is the feature, not a limitation.
 */

let salt = randomBytes(32);
let saltDay = new Date().toISOString().slice(0, 10);

function dailySalt(): Buffer {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== saltDay) {
    // the old salt is dropped, and with it any way to connect yesterday's hashes to today's
    salt = randomBytes(32);
    saltDay = today;
  }
  return salt;
}

export function anonId(req: Request): string {
  const h = createHash('sha256');
  h.update(dailySalt());
  h.update(req.ip ?? 'unknown');
  h.update(String(req.headers['user-agent'] ?? ''));
  return h.digest('hex').slice(0, 32);
}

/**
 * Platform from the user agent, three buckets deep.
 *
 * The full string is close to unique per device and works as a fingerprint, which is
 * exactly what the rest of this file is built to avoid. "ios" answers the product question
 * ("should the phone layout get more attention") without any of that.
 */
export function platformOf(req: Request): string | null {
  const ua = String(req.headers['user-agent'] ?? '');
  if (!ua) return null;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Mobile/i.test(ua)) return 'mobile';
  return 'desktop';
}

/** Host only. A full referrer URL is a piece of someone's browsing history. */
export function referrerHost(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return new URL(raw).hostname.slice(0, 120);
  } catch {
    return null;
  }
}

// ---- country lookup ----
//
// GeoLite2 is a local file: no third-party call on the request path, nothing leaves the
// host. It is optional on purpose — a missing database must degrade to "country unknown",
// never to a failed request. The file is fetched and refreshed by `geoipupdate` on the
// host; see the deployment notes.

type Lookup = (ip: string) => { country?: { iso_code?: string } | null } | null;
let lookup: Lookup | null = null;
let lookupTried = false;

async function geoLookup(): Promise<Lookup | null> {
  if (lookupTried) return lookup;
  lookupTried = true;
  const path = process.env.GEOIP_DB;
  if (!path) return null;
  try {
    const { open } = await import('maxmind');
    const reader = await open(path);
    lookup = (ip: string) => reader.get(ip) as ReturnType<Lookup>;
    log.info('geoip database loaded', { path });
  } catch (e) {
    log.warn('geoip database not available; countries will be unknown', { err: (e as Error).message });
    lookup = null;
  }
  return lookup;
}

export async function countryOf(req: Request): Promise<string | null> {
  const l = await geoLookup();
  if (!l || !req.ip) return null;
  try {
    const iso = l(req.ip.replace(/^::ffff:/, ''))?.country?.iso_code;
    return iso ? iso.slice(0, 2).toUpperCase() : null;
  } catch {
    return null;
  }
}

export type EventKind = 'open' | 'heartbeat' | 'message' | 'error' | 'install' | 'voice';

export async function recordEvent(args: {
  req: Request;
  kind: EventKind;
  userId?: number | null;
  sessionId?: number | null;
  appVersion?: string | null;
  referrer?: string | null;
  meta?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const country = await countryOf(args.req);
    await q(
      `INSERT INTO app_events
         (user_id, anon_day, kind, country, platform, app_version, referrer_host, session_id, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        args.userId ?? null,
        anonId(args.req),
        args.kind,
        country,
        platformOf(args.req),
        args.appVersion?.slice(0, 40) ?? null,
        referrerHost(args.referrer),
        args.sessionId ?? null,
        args.meta ? JSON.stringify(args.meta) : null,
      ],
    );

    // A signed-in user's country and platform are worth keeping on the user row so the
    // admin panel can group people without scanning the event table for every question.
    if (args.userId && country) {
      await q(
        `UPDATE users SET country = COALESCE(country, $2), last_platform = $3 WHERE id = $1`,
        [args.userId, country, platformOf(args.req)],
      );
    }
  } catch (e) {
    // Telemetry is never worth a failed request.
    log.warn('telemetry write failed', { err: (e as Error).message });
  }
}
