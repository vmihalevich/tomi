const TOKEN_KEY = 'tomi_admin_token';

/**
 * Same origin by default.
 *
 * The base used to be hardcoded to localhost:3580, so a production build shipped a dev
 * address. The panel is served next to the API, so an empty base is the right answer;
 * VITE_API still overrides it when the two live on different hosts.
 */
export const API: string = ((import.meta.env.VITE_API as string | undefined) ?? '').replace(/\/+$/, '');

export const token = {
  get: (): string => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (t: string): void => localStorage.setItem(TOKEN_KEY, t),
  clear: (): void => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const r = await fetch(API + path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(token.get() ? { authorization: `Bearer ${token.get()}` } : {}),
      ...opts.headers,
    },
  });
  const j: unknown = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg =
      typeof j === 'object' && j !== null && 'error' in j ? String((j as { error: unknown }).error) : `HTTP ${r.status}`;
    throw new ApiError(msg, r.status);
  }
  return j as T;
}

/**
 * The two mutating verbs, with the body already serialised.
 *
 * Every call site was writing the same `{ method, body: JSON.stringify(…) }` by hand, and
 * the one that forgot `JSON.stringify` sent `[object Object]` to a route that answered 400
 * without saying why. One place to get it right.
 */
export const patchJson = <T>(path: string, body: unknown): Promise<T> =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });

export const postJson = <T>(path: string, body: unknown = {}): Promise<T> =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) });
