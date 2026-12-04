// =====================================================================
// app.js — the field app screens
// =====================================================================
// Screens (picked from the ☰ menu or by tapping things):
//   #new           the entry form (fields follow the brief's table)
//   #paper         the same form, to type in a record kept on paper before
//                  the app: a past date, who wrote it, no location
//   #recent        last 30 days, "just mine" or "all entries", each with
//                  its sync and review status, plus a big SYNC button
//   #edit/<id>     the same form, filled in, to change an entry
//   #resolve/<id>  an edit clashed with someone else's: choose per field
//
// Saving never waits on the network; syncing happens whenever it can.
// =====================================================================

(async () => {
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => [...document.querySelectorAll(sel)];
    const form = $("#entry");
    let device = null;        // { key, name }: the employee this app is linked to
    let options = { types: [], pillars: [], projects: [] };
    let pendingPhotos = [];   // shrunk photos waiting for "Save"
    let gps = null;
    let syncing = false;
    let justSaved = null;     // client_id to highlight on Recent
    let editing = null;       // the entry being edited (#edit/<id>), or null
    let paper = false;        // #paper: typing in an old paper record

    // ---------- helpers ----------
    // build elements with textContent (never innerHTML with user text,
    // so a note can't inject HTML into the page)
    function el(tag, props = {}, ...kids) {
        const e = Object.assign(document.createElement(tag), props);
        kids.forEach(k => e.append(k));
        return e;
    }
    const localDay = (d = new Date()) => d.toLocaleDateString("en-CA");   // YYYY-MM-DD, phone's timezone
    const nameOf = (list, id) => (options[list].find(o => o.id === id) || { name: id }).name;
    const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
    const me = () => (device && device.name) || "";
    const isMine = (e) => String(e.recorded_by || "").trim().toLowerCase() === me().trim().toLowerCase();
    const LABELS = {
        project: "Project or business", pillar: "Pillar", entry_date: "Date", people_served: "Number of people served",
        employees: "Employees", hours_worked: "Hours worked", monthly_revenue_sbd: "Revenue (SBD)",
        story: "Story", note: "Note"
    };
    // a field's value, readable
    function show(field, v) {
        if (v === null || v === undefined || v === "") return "(empty)";
        if (field === "project") return nameOf("projects", v);
        if (field === "pillar") return nameOf("pillars", v);
        return String(v);
    }

    // ---------- connection pill ----------
    function showNet() {
        const on = navigator.onLine;
        $("#net").textContent = on ? "Online" : "Offline";
        $("#net").className = "pill " + (on ? "pill-on" : "pill-off");
    }

    // ---------- ☰ menu ----------
    function setMenu(open) {
        $("#menu").hidden = !open;
        $("#menu-btn").setAttribute("aria-expanded", String(open));
    }
    $("#menu-btn").addEventListener("click", () => setMenu($("#menu").hidden));
    $("#menu").addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
    document.addEventListener("click", (e) => { if (!e.target.closest(".bar")) setMenu(false); });

    // ---------- screens ----------
    async function route() {
        const name = me();
        $("#link").hidden = !!name;
        $("#menu-name").textContent = name;
        setMenu(false);

        const [view, id] = (location.hash.slice(1) || "new").split("/");
        const screen = { new: "new", paper: "new", edit: "new", recent: "recent", today: "recent", resolve: "resolve" }[view] || "new";
        ["new", "recent", "resolve"].forEach(v => { $("#view-" + v).hidden = !name || v !== screen; });
        scrollTo(0, 0);
        if (!name) return;

        if ((view === "paper") !== paper) setPaper(view === "paper");
        if (view === "edit") {
            const entry = (await FieldSync.listEntries()).find(e => e.client_id === id);
            if (!entry) { location.hash = "#recent"; return; }
            startEdit(entry);
        } else if (editing) {
            stopEdit();
        }

        if (screen === "new") {
            $("#view-title").textContent = editing ? "Edit entry" : paper ? "Paper record" : "New entry";
            $("#recent-saved").hidden = true;
            justSaved = null;
            if (!editing && !paper && !gps) findLocation();
        } else if (screen === "recent") {
            $("#view-title").textContent = "Recent & sync";
            drawRecent();
        } else {
            $("#view-title").textContent = "Choose a Version";
            drawResolve(id);
        }
    }
    addEventListener("hashchange", route);

    // after a save: banner on Recent, the entry highlighted
    function goRecent(message, clientId) {
        justSaved = clientId;
        $("#recent-saved").textContent = message;
        $("#recent-saved").hidden = false;
        location.hash = "#recent";
    }

    // ---------- link this app to its employee (once) ----------
    // uses the website login. on Android the installed app shares it, so
    // installing while signed in links straight away. otherwise: sign in
    // once, come back, done. the name can't be changed in the app.
    let linking = false;
    // Asks the server to link this app to the signed-in staff member and saves the device key it
    // returns. Needs the internet once; shows sign-in or retry steps if something's missing.
    async function linkApp() {
        if (linking) return;
        const status = $("#link-status");
        $("#link-signin").hidden = $("#link-after").hidden = $("#link-retry").hidden = true;
        if (!navigator.onLine) {
            status.textContent = "Connect to the internet once to set up this app.";
            $("#link-retry").hidden = false;
            return;
        }
        linking = true;
        status.textContent = "Linking…";
        try {
            const res = await fetch("/api/field/link", { method: "POST", credentials: "same-origin", cache: "no-store" });
            const body = await res.json().catch(() => ({}));
            if (res.ok && body.key) {
                device = { key: body.key, name: body.name, user_id: body.user_id };
                await FieldSync.setDevice(device);
                localStorage.removeItem("field-name");   // the old typed name
                $("#relink").hidden = true;
                await route();
                requestSync();
                return;
            }
            if (body.code === "sign_in") {
                status.textContent = "Sign in with your SR&C staff account to link this app.";
                $("#link-signin").hidden = $("#link-after").hidden = false;
            } else {
                status.textContent = body.error || "Couldn't link this app. Try again.";
                $("#link-retry").hidden = false;
            }
        } catch {
            status.textContent = "Couldn't reach the server. Try again with signal.";
            $("#link-retry").hidden = false;
        } finally {
            linking = false;
        }
    }
    $("#link-retry").addEventListener("click", linkApp);
    $("#relink-btn").addEventListener("click", async () => {
        // the form stays usable; entries go up once the new link works
        $("#link").hidden = false;
        scrollTo(0, 0);
        await linkApp();
    });
    // Shows the "link again" banner when the server said this app's key no longer works.
    async function showRelink() {
        $("#relink").hidden = !device || !(await FieldSync.isUnlinked());
    }

    // ---------- entry type -> which fields show ----------
    function showType() {
        const type = form.entry_type.value;

        // [data-show="visit people_served"] = only show for those types
        $$("[data-show]").forEach(n => { n.hidden = !n.dataset.show.split(" ").includes(type); });
        $$("[data-required-for]").forEach(i => { i.required = i.dataset.requiredFor === type; });

        // business metrics only make sense for a business
        const keep = form.project.value;
        const list = options.projects.filter(p => type !== "business" || p.business);
        form.project.replaceChildren(...list.map(p => el("option", { value: p.id, textContent: p.name })));
        if (list.some(p => p.id === keep)) form.project.value = keep;

        showConsent();
    }
    form.querySelectorAll("[name=entry_type]").forEach(r => r.addEventListener("change", showType));

    // the pillar is the project's (the server takes it from the project)
    const pillarOf = (projectId) => (options.projects.find(p => p.id === projectId) || {}).pillar || "";
    // the last project used comes back next time: most staff record for
    // the same project over and over
    form.project.addEventListener("change", () => localStorage.setItem("field-project", form.project.value));

    // ---------- date: today unless they change it ----------
    function showDate() {
        const v = form.entry_date.value;
        $("#date-text").textContent = !v ? "(none)" : v === localDay() ? "Today"
            : new Date(v + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    }
    $("#date-change").addEventListener("click", () => {
        $("#date-pick").hidden = false;
        $(".date-line").hidden = true;
        form.entry_date.focus();
    });
    form.entry_date.addEventListener("change", showDate);
    // Back to "today" (the date picker folds away).
    function resetDate() {
        form.entry_date.value = localDay();
        $("#date-pick").hidden = true;
        $(".date-line").hidden = false;
        showDate();
    }

    // ---------- paper records ----------
    // results written on paper before the app, typed in later. the date
    // must be before today (and not before SR&C began, 2025), and there's
    // no location: the phone's position now isn't where the visit was.
    const PAPER_MIN = "2025-01-01";
    function yesterday() {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        return localDay(d);
    }
    function setPaper(on) {
        paper = on;
        $("#paper-fields").hidden = !on;
        $("#paper-info").hidden = !on;
        $("#paper-saved").hidden = true;
        $(".gps-line").hidden = on;
        form.entry_date.min = on ? PAPER_MIN : "";
        form.entry_date.max = on ? yesterday() : "";
        if (on) {
            form.entry_date.value = "";
            $("#date-pick").hidden = false;
            $(".date-line").hidden = true;
        } else {
            form.paper_recorded_by.value = "";
            form.paper_ref.value = "";
            resetDate();
        }
        $("#save").textContent = on ? "Save Paper Record" : "Save on This Phone";
    }

    // consent is needed for photos or a story (brief); not when editing,
    // since consent stays as recorded
    function showConsent() {
        $("#consent").hidden = !!editing || (pendingPhotos.length === 0 && form.entry_type.value !== "story");
    }

    // ---------- edit mode ----------
    // the same form, filled in. type, photos, consent and GPS can't
    // change; any edit sends the entry back for review.
    function startEdit(entry) {
        editing = entry;
        form.querySelector(`[name=entry_type][value="${entry.entry_type}"]`).checked = true;
        form.querySelectorAll("[name=entry_type]").forEach(r => { r.disabled = true; });
        showType();
        FieldSync.EDITABLE.filter(f => f !== "pillar").forEach(f => { form[f].value = entry[f] === null || entry[f] === undefined ? "" : entry[f]; });
        showDate();
        // a paper record keeps a past date
        form.entry_date.min = entry.source === "paper" ? PAPER_MIN : "";
        form.entry_date.max = entry.source === "paper" ? yesterday() : "";
        $("#new-only").hidden = true;
        $("#consent").hidden = true;
        $("#mini-sync").hidden = true;
        $("#edit-info").textContent = "Recorded by " + entry.recorded_by + " on " + entry.entry_date + "." +
            (entry.synced_at ? " Saving sends it back for review." : "");
        $("#edit-info").hidden = false;
        $("#save").textContent = "Save Changes";
        $("#edit-cancel").hidden = false;
        showError("");
    }

    // Leaves edit mode: clears the form and goes back to recording a new entry.
    function stopEdit() {
        editing = null;
        form.querySelectorAll("[name=entry_type]").forEach(r => { r.disabled = false; });
        FieldSync.EDITABLE.filter(f => !["project", "pillar", "entry_date"].includes(f)).forEach(f => { form[f].value = ""; });
        form.entry_date.min = "";
        form.entry_date.max = "";
        resetDate();
        $("#new-only").hidden = false;
        $("#mini-sync").hidden = false;
        $("#edit-info").hidden = true;
        $("#save").textContent = "Save on This Phone";
        $("#edit-cancel").hidden = true;
        showType();
    }

    // ---------- photos: shrink BEFORE saving ----------
    // a phone photo is 3-5 MB; this makes it ~150-250 KB. that's the
    // difference between uploading on 3G and not.
    async function shrink(file) {
        const img = await createImageBitmap(file, { imageOrientation: "from-image" });
        // Draws the photo onto a canvas no bigger than `max` pixels on its longest side.
        const draw = (max) => {
            const scale = Math.min(1, max / Math.max(img.width, img.height));
            const c = el("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            return c;
        };
        const blob = await new Promise(r => draw(1280).toBlob(r, "image/jpeg", 0.7));
        const thumb = draw(160).toDataURL("image/jpeg", 0.6);   // tiny copy for the list
        img.close();
        return { blob, thumb };
    }

    $("#photos").addEventListener("change", async (e) => {
        const files = [...e.target.files];
        e.target.value = "";   // lets them add more in a second go
        for (const f of files) {
            try {
                pendingPhotos.push(await shrink(f));
            } catch {
                showError("Couldn't read one of those photos. Try taking it again.");
            }
        }
        drawPreviews();
    });

    // Thumbnails of the photos added to the entry so far, each with an × to remove it.
    function drawPreviews() {
        $("#previews").replaceChildren(...pendingPhotos.map((p, i) => {
            const remove = el("button", { type: "button", className: "x", textContent: "×", ariaLabel: "Remove photo" });
            remove.addEventListener("click", () => { pendingPhotos.splice(i, 1); drawPreviews(); });
            return el("span", { className: "thumb" }, el("img", { src: p.thumb, alt: "" }), remove);
        }));
        showConsent();
    }

    $("#shows-children").addEventListener("change", (e) => {
        $("#guardian-row").hidden = !e.target.checked;
    });

    // ---------- GPS: captured automatically ----------
    // satellites, not data, so it works with no signal. if the phone
    // can't get a fix (indoors, permission off) the entry still saves and
    // the reviewer sees "location missing" rather than losing the entry.
    function findLocation() {
        const status = $("#gps-status");
        $("#gps-retry").hidden = true;
        if (!("geolocation" in navigator)) { status.textContent = "This phone can't share location."; return; }
        status.textContent = "Finding location…";
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                gps = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, gps_accuracy_m: pos.coords.accuracy };
                status.textContent = "📍 Location captured (±" + Math.round(pos.coords.accuracy) + " m)";
            },
            (err) => {
                gps = null;
                status.textContent = err.code === 1
                    ? "Location is blocked. Allow it in the phone's settings."
                    : "No location yet. Try outside.";
                $("#gps-retry").hidden = false;
            },
            { enableHighAccuracy: true, timeout: 60000, maximumAge: 120000 }
        );
    }
    $("#gps-retry").addEventListener("click", findLocation);

    // ---------- save (new entry or edit) ----------
    function showError(msg) {
        $("#form-error").textContent = msg;
        $("#form-error").hidden = !msg;
    }

    // the editable fields, keeping only what applies to this type
    function readFields(type) {
        return {
            project: form.project.value,
            pillar: pillarOf(form.project.value),
            entry_date: form.entry_date.value,
            people_served: ["visit", "people_served"].includes(type) ? form.people_served.value : null,
            employees: type === "business" ? form.employees.value : null,
            hours_worked: type === "business" ? form.hours_worked.value : null,
            monthly_revenue_sbd: type === "business" ? form.monthly_revenue_sbd.value : null,
            story: type === "story" ? form.story.value.trim() : null,
            note: form.note.value.trim()
        };
    }

    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        showError("");
        if (!form.reportValidity()) return;

        if (editing) return saveEdit();

        const type = form.entry_type.value;
        const needsConsent = pendingPhotos.length > 0 || type === "story";

        // consent rules (the server checks these again)
        if (needsConsent) {
            const what = type === "story" ? "story" : "photos";
            if (!form.consent_by.value.trim()) return showError("Enter who gave consent for the " + what + ".");
            if (!form.consent_ok.checked) return showError("Confirm everyone shown or quoted agreed.");
            if (form.shows_children.checked && !form.guardian_consent.checked) {
                return showError("Children need a parent or guardian's consent. Remove the " + what + " if you don't have it.");
            }
        }

        if (paper && !(form.entry_date.value < localDay())) return showError("A paper record needs the date written on it, before today.");

        const now = new Date().toISOString();
        // a paper record's consent was given when the record was made
        const consentAt = paper ? new Date(form.entry_date.value + "T12:00:00").toISOString() : now;
        const consent = {
            consent_by: form.consent_by.value.trim(),
            children: form.shows_children.checked,
            guardian: form.guardian_consent.checked
        };
        const isStory = type === "story";
        const entry = {
            client_id: crypto.randomUUID(),   // made here, so retries can't duplicate it
            entry_type: type,
            ...readFields(type),
            consent_by: isStory ? consent.consent_by : null,
            consent_at: isStory ? consentAt : null,
            involves_children: isStory && consent.children,
            guardian_consent: isStory && consent.guardian,
            latitude: !paper && gps ? gps.latitude : null,
            longitude: !paper && gps ? gps.longitude : null,
            gps_accuracy_m: !paper && gps ? gps.gps_accuracy_m : null,
            source: paper ? "paper" : "app",
            paper_recorded_by: paper ? form.paper_recorded_by.value.trim() : "",
            paper_ref: paper ? form.paper_ref.value.trim() : "",
            recorded_by: me(),
            recorded_at: now
        };
        // keep plain bytes, not the Blob: iPhone Safari can lose Blobs saved in IndexedDB
        const photos = (await Promise.all(pendingPhotos.map(async p => ({ p, bytes: await p.blob.arrayBuffer() })))).map(({ p, bytes }) => ({
            client_id: crypto.randomUUID(),
            entry_client_id: entry.client_id,
            bytes,
            thumb: p.thumb,
            consent_by: consent.consent_by,
            consent_at: consentAt,
            shows_children: consent.children,
            guardian_consent: consent.guardian
        }));

        $("#save").disabled = true;
        try {
            await FieldSync.saveEntry(entry, photos);
        } catch {
            return showError("Couldn't save on this phone. Is the storage full?");
        } finally {
            $("#save").disabled = false;
        }

        // ask the browser not to clear our storage when space runs low
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

        // clear the form but keep type and project: faster when entering
        // several in a row
        ["people_served", "employees", "hours_worked", "monthly_revenue_sbd", "story", "note", "consent_by"]
            .forEach(n => { form[n].value = ""; });
        ["consent_ok", "shows_children", "guardian_consent"].forEach(n => { form[n].checked = false; });
        $("#guardian-row").hidden = true;
        pendingPhotos = [];
        drawPreviews();

        // paper: stay on the form with the type, project, date and writer
        // kept, ready for the next sheet in the pile
        if (paper) {
            form.paper_ref.value = "";
            showConsent();
            $("#paper-saved").textContent = "✓ Paper record saved on this phone" + (photos.length ? " with " + plural(photos.length, "photo", "photos") : "") +
                ". Type in the next one, or open Recent & Sync.";
            $("#paper-saved").hidden = false;
            scrollTo(0, 0);
            requestSync();
            return;
        }
        resetDate();
        gps = null;
        findLocation();   // fresh fix for the next entry

        goRecent("✓ Saved on this phone" + (photos.length ? " with " + plural(photos.length, "photo", "photos") : "") +
            (entry.latitude === null ? " (no location)" : "") + ".", entry.client_id);
        requestSync();
    });

    // Saves an edit to an existing entry on the phone (only the fields that changed), to be sent
    // on the next sync.
    async function saveEdit() {
        const fields = readFields(editing.entry_type);
        const changed = FieldSync.differences(fields, editing);
        const id = editing.client_id;
        if (!changed.length) { location.hash = "#recent"; return; }   // nothing changed
        $("#save").disabled = true;
        try {
            await FieldSync.editEntry(id, fields, me());
        } catch {
            return showError("Couldn't save on this phone. Try again.");
        } finally {
            $("#save").disabled = false;
        }
        goRecent("✓ Changes saved on this phone.", id);
        requestSync();
    }

    // ---------- Recent screen ----------
    // sync state first (what this phone still has to do), then review
    // state (what the office decided)
    function entryStatus(e) {
        const waitingPhotos = e.photos.filter(p => !p.synced_at && !p.rejected).length;
        if (e.rejected) return { text: "Not accepted: " + e.rejected, cls: "bad" };
        if (!e.synced_at) return { text: "Waiting to sync", cls: "wait" };
        if (e.conflict) return { text: "Needs your choice", cls: "bad" };
        if (e.edit && e.edit.rejected) return { text: "Edit not accepted: " + e.edit.rejected, cls: "bad" };
        if (e.edit) return { text: "Edits pending sync", cls: "wait" };
        if (waitingPhotos) return { text: "Synced · " + plural(waitingPhotos, "photo", "photos") + " waiting", cls: "wait" };
        return { text: "✓ Synced", cls: "good" };
    }

    // One entry in the Recent list: when, what, its status (waiting to send, sent, approved,
    // needs a choice...), and an Edit button where allowed.
    function entryItem(e) {
        const s = entryStatus(e);
        const when = new Date(e.recorded_at);
        const whenText = (localDay(when) === localDay() ? "Today" : when.toLocaleDateString([], { day: "numeric", month: "short" })) +
            " " + when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        let details = nameOf("types", e.entry_type);
        if (e.people_served !== null && e.people_served !== undefined && e.people_served !== "") details += " · " + e.people_served + " people";
        if (e.entry_type === "business") details += " · " + e.employees + " staff · " + e.hours_worked + " hrs · SBD " + e.monthly_revenue_sbd;
        const hasLocation = e.has_location !== undefined ? e.has_location : e.latitude !== null && e.latitude !== undefined;
        const where = e.source === "paper" ? " · 📄 paper record" : hasLocation ? " · 📍" : " · no location";

        const top = el("div", { className: "entry-top" },
            el("strong", { textContent: nameOf("projects", e.project) }),
            el("span", { className: "status " + s.cls, textContent: s.text }));
        const meta = [whenText];
        if (!isMine(e)) meta.push("by " + e.recorded_by);
        const li = el("li", { className: "entry " + s.cls },
            top,
            el("div", { className: "small", textContent: meta.join(" · ") + " · " + details + where }));

        // review status from the office (only once the server has it)
        if (e.synced_at && e.status) {
            li.append(el("span", { className: "review review-" + e.status.split(" ")[0].toLowerCase(), textContent: e.status }));
        }
        if (e.story) li.append(el("div", { className: "note", textContent: e.story.length > 140 ? e.story.slice(0, 140) + "…" : e.story }));
        if (e.note) li.append(el("div", { className: "note", textContent: e.note }));
        if (e.photos.length) {
            li.append(el("div", { className: "thumbs" }, ...e.photos.map(p => el("img", { src: p.thumb, alt: "" }))));
        } else if (e.photo_count) {
            li.append(el("div", { className: "small", textContent: "📷 " + e.photo_count + " (on the server)" }));
        }
        const badPhoto = e.photos.find(p => p.rejected);
        if (badPhoto) li.append(el("div", { className: "error", textContent: "Photo not accepted: " + badPhoto.rejected }));
        const stuckPhoto = e.photos.find(p => !p.synced_at && !p.rejected && p.last_error);
        if (stuckPhoto) li.append(el("div", { className: "small", textContent: "Photo will retry: " + stuckPhoto.last_error }));

        const actions = el("div", { className: "actions" });
        if (e.conflict) {
            actions.append(el("a", { className: "btn-small btn-alert", href: "#resolve/" + e.client_id, textContent: "Choose a version" }));
        } else {
            actions.append(el("a", { className: "link", href: "#edit/" + e.client_id, textContent: "Edit" }));
        }
        // only entries the server doesn't have yet can be deleted here
        if (!e.synced_at) {
            const del = el("button", { type: "button", className: "link", textContent: "Delete" });
            del.addEventListener("click", async () => {
                if (confirm("Delete this entry from the phone? It hasn't synced, so it will be gone.")) {
                    await FieldSync.deleteEntry(e.client_id);
                }
            });
            actions.append(del);
        }
        li.append(actions);
        if (e.client_id === justSaved) li.classList.add("just-saved");
        return li;
    }

    // The Recent list: "mine" or the whole team's entries (choice remembered on the phone).
    async function drawRecent() {
        const all = await FieldSync.listEntries();
        const filter = localStorage.getItem("field-filter") || "mine";
        form.ownerDocument.querySelector(`[name=who_filter][value="${filter}"]`).checked = true;
        // conflicts float to the top: they need a person
        const list = all.filter(e => filter === "all" || isMine(e))
            .sort((a, b) => (b.conflict ? 1 : 0) - (a.conflict ? 1 : 0));
        $("#recent-list").replaceChildren(...list.map(entryItem));
        if (!list.length) {
            $("#recent-list").append(el("li", { className: "empty",
                textContent: filter === "all" ? "No entries in the last 30 days." : "You have no entries in the last 30 days." }));
        }
    }
    $$("[name=who_filter]").forEach(r => r.addEventListener("change", () => {
        localStorage.setItem("field-filter", r.value);
        drawRecent();
    }));

    // ---------- conflict: choose per field ----------
    let resolving = null;
    // Someone else edited the same entry: show each differing field with "mine" and "theirs" so the
    // staff member picks, field by field.
    async function drawResolve(id) {
        const e = (await FieldSync.listEntries()).find(x => x.client_id === id);
        if (!e || !e.conflict) { location.hash = "#recent"; return; }
        resolving = e;
        const theirs = e.conflict.server;
        // pillar follows the project, so it's never a separate choice
        const fields = FieldSync.differences(e.edit.fields, theirs).filter(f => f !== "pillar");
        $("#resolve-intro").textContent = (theirs.updated_by || "Someone") + " changed this " +
            nameOf("projects", theirs.project) + " entry on the server while you were editing it. " +
            "For each difference, choose which to keep. Nothing is saved until you do.";
        $("#resolve-fields").replaceChildren(...fields.map(f => el("fieldset", { className: "pick" },
            el("legend", { textContent: LABELS[f] }),
            el("label", {}, el("input", { type: "radio", name: "pick_" + f, value: "mine", required: true }),
                el("span", {}, el("b", { textContent: "Yours: " }), show(f, e.edit.fields[f]))),
            el("label", {}, el("input", { type: "radio", name: "pick_" + f, value: "theirs", required: true }),
                el("span", {}, el("b", { textContent: (theirs.updated_by || "Server") + "'s: " }), show(f, theirs[f]))))));
        $("#resolve-error").hidden = true;
    }
    // "Keep all mine" / "Keep all theirs" buttons.
    const pickAll = (which) => $$("#resolve-fields input[value=" + which + "]").forEach(r => { r.checked = true; });
    $("#keep-mine").addEventListener("click", () => pickAll("mine"));
    $("#keep-theirs").addEventListener("click", () => pickAll("theirs"));

    $("#resolve").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (!$("#resolve").reportValidity()) return;
        const theirs = resolving.conflict.server;
        // start from their version, take mine wherever I picked mine
        const chosen = {};
        FieldSync.EDITABLE.forEach(f => {
            const pick = $("#resolve").querySelector(`[name=pick_${f}]:checked`);
            chosen[f] = pick && pick.value === "mine" ? resolving.edit.fields[f] : theirs[f];
        });
        chosen.pillar = pillarOf(chosen.project) || theirs.pillar;
        await FieldSync.resolveConflict(resolving.client_id, chosen, me());
        goRecent("✓ Your choice is saved. It goes up with the next sync.", resolving.client_id);
        requestSync();
    });

    // ---------- sync status everywhere ----------
    async function drawStatus(note) {
        const c = await FieldSync.counts();
        const total = c.entries + c.edits + c.photos;
        const parts = [];
        if (c.entries) parts.push(plural(c.entries, "entry", "entries"));
        if (c.edits) parts.push(plural(c.edits, "edit", "edits"));
        if (c.photos) parts.push(plural(c.photos, "photo", "photos"));
        let text = parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") + " waiting to sync." : "Everything is synced.";
        if (c.conflicts) text += " " + plural(c.conflicts, "entry needs", "entries need") + " your choice.";

        $("#mini-status").textContent = text;
        $("#menu-badge").textContent = total + c.conflicts;
        $("#menu-badge").hidden = !(total + c.conflicts);
        if (!syncing) {
            $("#sync-count").textContent = !navigator.onLine ? "offline" : total ? total + " waiting" : "all synced ✓";
            $("#sync-status").textContent = text + (note ? " " + note : "");
        }
        $("#sync-btn").classList.toggle("done", !total);
        showRelink();
    }

    // Sends and fetches now (the Sync button, and automatic triggers), showing progress.
    async function syncNow() {
        if (syncing) return;
        if (!navigator.onLine) return drawStatus("You're offline; it'll send when you have signal.");
        syncing = true;
        $("#sync-btn").classList.add("busy");
        $("#sync-btn").disabled = true;
        $("#sync-count").textContent = "syncing…";
        $("#sync-status").textContent = "Sending and checking for updates…";
        let result;
        try {
            result = await FieldSync.syncAll();
        } finally {
            syncing = false;
            $("#sync-btn").classList.remove("busy");
            $("#sync-btn").disabled = false;
        }
        await drawStatus(result.unlinked ? "Not sent: this app needs linking again." : result.reachedServer ? "" : "Couldn't reach the server; will keep trying.");
    }

    // Asks for a sync as soon as possible, even later in the background where the phone allows it.
    async function requestSync() {
        // Android: let the browser sync even after the app is closed
        try {
            const reg = await navigator.serviceWorker.ready;
            if (reg.sync) await reg.sync.register("field-sync");
        } catch { /* not supported (iPhone): the triggers below cover it */ }
        syncNow();
    }

    $("#sync-btn").addEventListener("click", syncNow);
    addEventListener("online", () => { showNet(); if (device) syncNow(); else linkApp(); });
    addEventListener("offline", () => { showNet(); drawStatus(); });
    // coming back from signing in: link. otherwise: sync.
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) return;
        if (device) syncNow(); else linkApp();
    });
    // keep trying while the app is open; a quiet check for other
    // people's changes every 5 minutes, a quicker retry if we owe the
    // server something
    let ticks = 0;
    setInterval(async () => {
        ticks++;
        const c = await FieldSync.counts();
        if (device && navigator.onLine && (c.entries || c.edits || c.photos || ticks % 5 === 0)) syncNow();
    }, 60000);

    // redraw whenever the page OR the service worker changes something
    FieldSync.onChange(() => {
        drawStatus();
        if (!$("#view-recent").hidden) drawRecent();
    });

    // ---------- start ----------
    showNet();
    $("#entry-date").max = localDay();
    resetDate();
    device = await FieldSync.getDevice().catch(() => null);
    try {
        options = await (await fetch("/assets/field/options.json")).json();
    } catch {
        showError("Couldn't load the project list. Open the app once with signal.");
    }
    showType();
    const lastProject = localStorage.getItem("field-project");
    if (lastProject && [...form.project.options].some(o => o.value === lastProject)) form.project.value = lastProject;
    await route();
    await drawStatus();
    if (device) syncNow(); else linkApp();
})();
