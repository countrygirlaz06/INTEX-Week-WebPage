// =====================================================================
// field/sw.js — the field app's service worker
// =====================================================================
// Served at /field/sw.js with scope "/field", so it only ever handles
// the field app, never the public site. It:
//   1. saves the app's files on the phone so it opens with no signal
//   2. on Android, syncs queued entries even after the app is closed
//      (Background Sync; iPhone doesn't have it, the page covers that)
//
// IMPORTANT: change CACHE (field-v7 -> field-v8) whenever these files
// change, so phones throw out the old copy.
// =====================================================================

importScripts("/assets/field/sync.js");   // the same FieldSync the page uses

const CACHE = "field-v21";
const FILES = [
    "/field/app",
    "/assets/field/manifest.json",
    "/assets/field/gate.js",
    "/assets/field/install.js",
    "/assets/field/app.js",
    "/assets/field/sync.js",
    "/assets/field/field.css?v=3",   // same URL the page requests, so it downloads once
    "/assets/field/options.json",
    "/assets/field/icons/icon-192.png",
    "/assets/field/icons/icon-512.png",
    "/assets/field/icons/apple-touch-icon.png"
];

// first visit: download and save everything the app needs
self.addEventListener("install", (e) => {
    e.waitUntil(// cache: "reload" skips the browser's own 1-hour cache, so a new version
    // never saves an old copy of a file
    caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
    self.skipWaiting();   // start using the new version right away
});

// new version took over: delete old saved copies
self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// requests for the app's own files: answer from the phone's saved copy
// instantly, and refresh that copy in the background when there's
// signal ("stale-while-revalidate"). on slow 3G this beats waiting on
// the network, and the next open picks up any update.
// everything else (the sync API, admin pages) goes straight to the
// network: those must never be answered from an old copy.
self.addEventListener("fetch", (e) => {
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== "GET" || url.origin !== location.origin || !FILES.includes(url.pathname)) return;

    e.respondWith(
        caches.open(CACHE).then(async (cache) => {
            const saved = await cache.match(req, { ignoreSearch: true });
            const fresh = fetch(req, { cache: "no-cache" })
                .then((res) => {
                    if (res.ok) cache.put(req, res.clone());
                    return res;
                })
                .catch(() => saved);   // offline: fall back to the saved copy
            if (saved) e.waitUntil(fresh);   // keep refreshing after we answer
            return saved || fresh;
        })
    );
});

// Background Sync: the page registers "field-sync" after each save. the
// browser fires this when the phone is back online, even if the app is
// closed. throwing tells the browser "not done, try again later".
self.addEventListener("sync", (e) => {
    if (e.tag !== "field-sync") return;
    e.waitUntil(
        FieldSync.syncAll().then((left) => {
            if (left.entries || left.photos) throw new Error("still queued");
        })
    );
});
