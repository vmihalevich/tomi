/*
 * The kill switch for the old service worker. Served at https://tomi.nextwell.top/sw.js .
 *
 * WHAT WAS HERE BEFORE
 * Until the site moved, the canvas app was served at "/" and its Workbox worker was
 * registered at scope "/" with registerType 'autoUpdate'. It precached index.html and
 * answered every navigation from the cache. So on the day the landing page took over "/",
 * every browser that had ever opened Tomi kept painting the old canvas app there instead —
 * from its own disk, forever, with no request reaching this server and nothing in the logs
 * to say so. The app itself moved to /app/ and registers /app/sw.js at scope /app/; the
 * stale registration at "/" is what this file exists to remove.
 *
 * WHY IT WORKS
 * A browser holding that registration re-fetches the script it registered — this URL — on
 * navigation (at most once a day) and compares the bytes. They differ, so this worker
 * installs, calls skipWaiting so it does not sit in `waiting` behind a tab that never
 * closes, takes over the clients of that same registration, throws away every cache the old
 * one filled, unregisters itself, and re-navigates the open windows so they land on the real
 * page. It defines no fetch handler at all: from the moment it activates, requests go to the
 * network, which is the entire point.
 *
 * The Caddyfile serves it with Cache-Control: no-cache. Without that, a browser could
 * satisfy its own update check from an HTTP cache entry for the *old* worker and never see
 * this file — the one failure mode that would leave a visitor stranded with no way out.
 *
 * DO NOT DELETE THIS FILE.
 * "Nobody can still be on the old worker by now" is not something this server can observe:
 * a phone that last opened Tomi before the move and opens it again in two years arrives with
 * the same stale registration, and if /sw.js 404s by then, its browser keeps the old worker
 * (a failed update check is not a reason to drop a registration) and shows the old app.
 * It costs a few hundred bytes to keep serving. Keep serving it.
 */

self.addEventListener('install', () => {
  // Do not wait for every tab holding the old app to close first.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Everything the old worker precached — the app shell, its hashed bundle, the fonts
      // and lazy chunks it kept in named runtime caches. All of it now describes a page
      // that no longer exists at this path.
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));

      // Removes the registration at scope "/". This worker keeps running until its clients
      // go away, which is what makes the navigation below possible.
      await self.registration.unregister();

      // An open tab would otherwise keep showing the cached app until someone reloaded it.
      // navigate() rejects for a client this worker does not control, and that is a normal
      // outcome rather than a failure, so each one is caught on its own.
      const clients = await self.clients.matchAll({ type: 'window' });
      await Promise.all(
        clients.map((client) => client.navigate(client.url).catch(() => {})),
      );
    })(),
  );
});
