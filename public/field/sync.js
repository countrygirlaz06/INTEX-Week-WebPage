// =====================================================================
// sync.js — saves entries on the phone, syncs both ways with the server
// =====================================================================
// Loaded by BOTH the field app page and the service worker (sw.js), so
// syncing can happen with the app open, or in the background on
// Android after it's closed. Exposes one global: FieldSync.
//
// A sync does, in order:
//   1. send NEW entries          POST /api/field-entries
//   2. send their photos         POST /api/field-entries/:id/photos
//   3. send EDITS                PUT  /api/field-entries/:id
//   4. pull what CHANGED         GET  /api/field-entries?since=...
//      (the team's last 30 days, text only: review status, other
//      people's entries, other people's edits)
//
// How it stays "nothing lost, nothing duplicated":
//   - everything is saved to IndexedDB (the phone's built-in database)
//     BEFORE anything touches the network
//   - entries, photos and edits each get an id made on the phone
//     (crypto.randomUUID); the server ignores ids it's already seen
//   - something is only marked synced after the server says OK
//   - an edit carries the version it started from. if someone else
//     changed the entry first, the server refuses it (409) and the
//     entry is marked as a conflict: staff see both and choose.
//
// Each entry on the phone can carry:
//   synced_at   the server has it
//   version     the server's version we last saw
//   edit        { edit_id, base_version, fields } waiting to go up
//   conflict    { server: {...} } the server's copy that clashed
//   rejected    why the server refused a new entry (won't retry)
//
// Who: the app is linked once to one employee (meta "device" =
// { key, name }). Every request carries the key; the server records
// entries under that employee. If the server answers 401 the sync
// stops and NOTHING is marked rejected: entries wait until it's linked.
// =====================================================================

const FieldSync = (() => {
    const DB_NAME = "srca-field";
    const DB_VERSION = 2;   // 2 added the "meta" store (last pull time)
    const KEEP_DAYS = 30;   // matches what the server sends

    // the fields an edit can change (same list as db/field-store.js)
    const EDITABLE = ["project", "pillar", "entry_date", "people_served", "employees",
        "hours_worked", "monthly_revenue_sbd", "story", "note"];
    const NUMERIC = ["people_served", "employees", "hours_worked", "monthly_revenue_sbd"];

    // tell open pages to redraw when something changes (works between
    // the service worker and the page too)
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("field-sync") : null;

    // Opens the phone's database (IndexedDB) once and reuses it. onupgradeneeded creates the
    // stores (tables) the first time, or adds new ones when DB_VERSION goes up.
    let dbPromise = null;
    function openDb() {
        if (!dbPromise) {
            dbPromise = new Promise((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains("entries")) db.createObjectStore("entries", { keyPath: "client_id" });
                    if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "client_id" });
                    if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        return dbPromise;
    }

    // run fn inside a transaction; resolves when it's safely written
    async function withStores(names, mode, fn) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const t = db.transaction(names, mode);
            let result;
            const out = fn(...names.map(n => t.objectStore(n)));
            if (out && "onsuccess" in out) out.onsuccess = () => { result = out.result; };
            t.oncomplete = () => resolve(result);
            t.onerror = () => reject(t.error);
            t.onabort = () => reject(t.error);
        });
    }

    // Short helpers for reading and writing one store: everything, one record, save one record,
    // and the "meta" store's settings (device, last pull time, ...).
    const getAll = name => withStores([name], "readonly", s => s.getAll());
    const get = (name, key) => withStores([name], "readonly", s => s.get(key));
    const put = (name, value) => withStores([name], "readwrite", s => { s.put(value); });
    const getMeta = key => withStores(["meta"], "readonly", s => s.get(key));
    const setMeta = (key, value) => withStores(["meta"], "readwrite", s => { s.put(value, key); });

    // ---------- the employee this app is linked to ----------
    const getDevice = () => getMeta("device");
    // Saves the linked employee and device key, and retries anything refused for lack of a link.
    async function setDevice(device) {
        await setMeta("device", device);
        await setMeta("unlinked", false);
        await retryLinkRejects();
        changed();
    }
    // True after the server said this app's key isn't valid any more.
    const isUnlinked = async () => !!(await getMeta("unlinked"));

    // before linking existed, the server refused entries whose typed name
    // didn't match an account, and an older copy of this file treated a
    // 401 as a refusal. give those another go now the phone has a key.
    const LINK_PROBLEM = /not linked|doesn't match a staff account|recorded_by required|updated_by required/i;
    async function retryLinkRejects() {
        const [entries, photos] = await Promise.all([getAll("entries"), getAll("photos")]);
        await withStores(["entries", "photos"], "readwrite", (es, ps) => {
            entries.forEach(e => {
                let touched = false;
                if (e.rejected && LINK_PROBLEM.test(e.rejected)) { delete e.rejected; touched = true; }
                if (e.edit && e.edit.rejected && LINK_PROBLEM.test(e.edit.rejected)) { delete e.edit.rejected; touched = true; }
                if (touched) es.put(e);
            });
            photos.forEach(p => { if (p.rejected && LINK_PROBLEM.test(p.rejected)) { delete p.rejected; ps.put(p); } });
        });
    }

    // a page doesn't hear its own BroadcastChannel messages, so local
    // listeners get called directly and the channel covers the others
    const listeners = [];
    // Tells every open screen that the data changed (so lists redraw). onChange registers a listener.
    function changed() {
        listeners.forEach(fn => fn());
        if (channel) channel.postMessage("changed");
    }
    function onChange(fn) {
        listeners.push(fn);
        if (channel) channel.addEventListener("message", fn);
    }

    // "12", 12 and "12.0" are the same number; "" and null are both empty
    function same(field, a, b) {
        const norm = v => (v === null || v === undefined || v === "") ? ""
            : NUMERIC.includes(field) ? String(Number(v)) : String(v).trim();
        return norm(a) === norm(b);
    }
    // fields where two versions disagree
    function differences(a, b) {
        return EDITABLE.filter(f => !same(f, a[f], b[f]));
    }

    // ---------- local changes ----------

    // save a new entry and its photos in ONE transaction: either all of
    // it is on the phone, or none of it is
    async function saveEntry(entry, photos) {
        await withStores(["entries", "photos"], "readwrite", (es, ps) => {
            es.put(entry);
            photos.forEach(p => ps.put(p));
        });
        changed();
    }

    // edit an entry. not on the server yet: just change it (it goes up
    // as a new entry). already on the server: queue an edit that says
    // which version it started from.
    async function editEntry(clientId, fields, updatedBy) {
        const e = await get("entries", clientId);
        if (!e) throw new Error("entry not found");
        if (!e.synced_at) {
            Object.assign(e, fields);
            delete e.rejected;   // give a refused entry another go
        } else {
            e.edit = {
                edit_id: crypto.randomUUID(),   // new id each time: a resend of THIS edit is safe
                base_version: e.edit ? e.edit.base_version : e.version,
                fields,
                updated_by: updatedBy,
                edited_at: new Date().toISOString()
            };
        }
        await put("entries", e);
        changed();
    }

    // staff picked, field by field, between their edit and the server's
    // copy. what they chose becomes a new edit on top of the server's
    // version, so it goes through next sync.
    async function resolveConflict(clientId, chosenFields, updatedBy) {
        const e = await get("entries", clientId);
        if (!e || !e.conflict) return;
        const server = e.conflict.server;
        Object.assign(e, server, { version: server.version });   // the server's copy is the new base
        e.edit = differences(chosenFields, server).length
            ? { edit_id: crypto.randomUUID(), base_version: server.version, fields: chosenFields, updated_by: updatedBy, edited_at: new Date().toISOString() }
            : null;   // they kept everything from the server: nothing to send
        e.conflict = null;
        await put("entries", e);
        changed();
    }

    // Removes an entry and its photos from the phone.
    async function deleteEntry(clientId) {
        const photos = (await getAll("photos")).filter(p => p.entry_client_id === clientId);
        await withStores(["entries", "photos"], "readwrite", (es, ps) => {
            es.delete(clientId);
            photos.forEach(p => ps.delete(p.client_id));
        });
        changed();
    }

    // every entry on the phone, newest first, with its photos and the
    // values to SHOW (the entry plus any edit waiting to go up)
    async function listEntries() {
        const [entries, photos] = await Promise.all([getAll("entries"), getAll("photos")]);
        return entries
            .map(e => ({ ...e, ...(e.edit ? e.edit.fields : {}), base: e, photos: photos.filter(p => p.entry_client_id === e.client_id) }))
            .sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)));
    }

    // what still needs to go up, and what needs a person
    async function counts() {
        const [entries, photos] = await Promise.all([getAll("entries"), getAll("photos")]);
        return {
            entries: entries.filter(e => !e.synced_at && !e.rejected).length,
            edits: entries.filter(e => e.edit && !e.conflict && !e.edit.rejected).length,
            photos: photos.filter(p => !p.synced_at && !p.rejected).length,
            conflicts: entries.filter(e => e.conflict).length
        };
    }

    // ---------- syncing ----------

    // a fetch that gives up after 30s. on "lie-fi" (one bar, nothing
    // moving) a plain fetch can hang for minutes.
    // every request carries the device key. a 401 means the key no longer
    // works: stop this sync without touching anything (see doSync).
    class Unlinked extends Error {}
    let deviceKey = null;
    // One request to the server with the device key. Any 401 answer throws Unlinked.
    async function send(url, options = {}) {
        const res = await fetch(url, {
            ...options,
            headers: { ...(options.headers || {}), Authorization: "Bearer " + deviceKey },
            signal: AbortSignal.timeout(30000)
        });
        if (res.status === 401) throw new Unlinked();
        return res;
    }

    // The server's error message from a failed response, or the HTTP status text.
    async function errorText(res) {
        try { return (await res.json()).error || res.statusText; } catch { return res.statusText; }
    }

    // the server's copy of an entry becomes ours (keeps our photos,
    // our pending edit and any conflict)
    function fromServer(local, server) {
        return { ...(local || {}), ...server, synced_at: (local && local.synced_at) || new Date().toISOString() };
    }

    // only one sync at a time inside this page/worker. (if the page AND
    // the service worker sync at once, the server's duplicate checks
    // keep that safe too.)
    let running = null;
    function syncAll() {
        if (!running) running = doSync().finally(() => { running = null; });
        return running;
    }

    // One full sync, in four steps (numbered below): send new entries, send photos one at a time,
    // send edits, then pull what changed on the server. Returns counts for the status line.
    async function doSync() {
        let reachedServer = true;
        const device = await getDevice();
        if (!device || !device.key) return { ...(await counts()), reachedServer: false, unlinked: true };
        deviceKey = device.key;
        try {
            // ---- 1. new entries ----
            for (const e of await getAll("entries")) {
                if (e.synced_at || e.rejected) continue;
                const { synced_at, rejected, edit, conflict, base, photos, ...body } = e;
                const res = await send("/api/field-entries", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                });
                if (res.ok) {
                    const { entry } = await res.json();
                    await put("entries", fromServer(e, entry));
                } else if (res.status >= 400 && res.status < 500) {
                    // the server will never accept it as-is: stop retrying, show why
                    e.rejected = await errorText(res);
                    await put("entries", e);
                } else {
                    continue;   // server trouble: leave it, try next time
                }
                changed();
            }

            // ---- 2. photos, one at a time, only once their entry is up ----
            const syncedIds = new Set((await getAll("entries")).filter(e => e.synced_at).map(e => e.client_id));
            for (const p of await getAll("photos")) {
                if (p.synced_at || p.rejected || !syncedIds.has(p.entry_client_id)) continue;
                const form = new FormData();
                form.append("client_id", p.client_id);
                form.append("consent_by", p.consent_by);
                form.append("consent_at", p.consent_at);
                form.append("shows_children", p.shows_children ? "yes" : "no");
                form.append("guardian_consent", p.guardian_consent ? "yes" : "no");
                // newer photos are kept as plain bytes; older ones as a Blob, which iPhone
                // Safari can lose from IndexedDB. read it first so a lost file shows up
                // as a clear message instead of a sync that silently never finishes.
                let file;
                try {
                    file = new Blob([p.bytes || await p.blob.arrayBuffer()], { type: "image/jpeg" });
                    if (!file.size) throw new Error("empty");
                } catch {
                    p.rejected = "The photo file was lost on this phone. Take it again in a new entry.";
                    await put("photos", p);
                    changed();
                    continue;
                }
                form.append("photo", file, p.client_id + ".jpg");   // file last
                const res = await send("/api/field-entries/" + p.entry_client_id + "/photos", { method: "POST", body: form });
                if (res.ok) {
                    p.synced_at = new Date().toISOString();
                    p.blob = null;   // free the space; the small thumbnail stays for the list
                    p.bytes = null;
                    delete p.last_error;
                } else if (res.status === 409 || res.status >= 500) {
                    // entry not there yet / server trouble: retry later, but remember why
                    p.last_error = await errorText(res);
                    await put("photos", p);
                    changed();
                    continue;
                } else {
                    p.rejected = await errorText(res);
                }
                await put("photos", p);
                changed();
            }

            // ---- 3. edits ----
            for (const e of await getAll("entries")) {
                if (!e.synced_at || !e.edit || e.conflict || e.edit.rejected) continue;
                const res = await send("/api/field-entries/" + e.client_id, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        edit_id: e.edit.edit_id,
                        base_version: e.edit.base_version,
                        updated_by: e.edit.updated_by || e.recorded_by,
                        ...e.edit.fields
                    })
                });
                if (res.ok) {
                    const { entry } = await res.json();
                    await put("entries", { ...fromServer(e, entry), edit: null });
                } else if (res.status === 409) {
                    // someone else changed it first. if they happen to have
                    // made the same change, there's nothing to choose.
                    const { server } = await res.json();
                    if (!differences(e.edit.fields, server).length) {
                        await put("entries", { ...fromServer(e, server), edit: null });
                    } else {
                        await put("entries", { ...e, conflict: { server } });
                    }
                } else if (res.status >= 400 && res.status < 500) {
                    e.edit.rejected = await errorText(res);
                    await put("entries", e);
                } else {
                    continue;
                }
                changed();
            }

            // ---- 4. pull what changed on the server ----
            const since = await getMeta("pull_since");
            const res = await send("/api/field-entries" + (since ? "?since=" + encodeURIComponent(since) : ""), { cache: "no-store" });
            if (res.ok) {
                const { entries, server_time } = await res.json();
                for (const server of entries) {
                    const local = await get("entries", server.client_id);
                    const merged = fromServer(local, server);
                    // a conflict always compares against the LATEST server copy
                    if (local && local.conflict) merged.conflict = { server };
                    await put("entries", merged);
                }
                await setMeta("pull_since", server_time);
                await prune();
                if (entries.length) changed();
            }
            if (await isUnlinked()) { await setMeta("unlinked", false); changed(); }
        } catch (err) {
            if (err instanceof Unlinked) {
                // the server knows this phone's key no more. keep everything.
                await setMeta("unlinked", true);
                changed();
                return { ...(await counts()), reachedServer: true, unlinked: true };
            }
            // no signal or timed out. everything not marked synced stays
            // queued and goes next time.
            reachedServer = false;
        }
        return { ...(await counts()), reachedServer };
    }

    // drop synced entries older than 30 days (nothing pending on them)
    // so the phone doesn't fill up
    async function prune() {
        const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
        const old = (await getAll("entries")).filter(e => e.synced_at && !e.edit && !e.conflict && e.entry_date < cutoff);
        if (!old.length) return;
        const ids = new Set(old.map(e => e.client_id));
        const photos = (await getAll("photos")).filter(p => ids.has(p.entry_client_id) && p.synced_at);
        await withStores(["entries", "photos"], "readwrite", (es, ps) => {
            old.forEach(e => es.delete(e.client_id));
            photos.forEach(p => ps.delete(p.client_id));
        });
    }

    return {
        saveEntry, editEntry, resolveConflict, deleteEntry, listEntries, counts, syncAll, onChange,
        differences, EDITABLE, getDevice, setDevice, isUnlinked, retryLinkRejects
    };
})();
