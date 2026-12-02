# Solomon Rise & Care Association

Three public prototype pages built with Node.js, Express, EJS, and PostgreSQL.

## Run locally

```sh
npm ci
npm start
```

Open `http://localhost:3000`. With no database configured, development runs in demo mode and discards form submissions. Use sample details when testing. The port defaults to 3000 and can be set with `PORT`.

## Connect PostgreSQL

The database is the 13-table design from the IS 402 ERD ([`db/erd.png`](db/erd.png)) plus `donation_pledges` for quick donations (not yet drawn on the ERD), all in one `srca` schema (`db/schema.sql`). Run these once against a development database before starting the app (each is safe to re-run):

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema.sql          # tables + lookup rows (roles, pillars, support types)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/seed-projects.sql   # SR&C projects and businesses
node scripts/create-admin.js you@example.org "First [Middle] Last"  # first admin account
npm start
```

`db/sample-data.sql` (optional, never in production) adds demo donations and approved field entries once a partner and an employee account exist.

| Area | Tables |
| --- | --- |
| Lookups | `roles`, `pillars`, `support_types` |
| Accounts & security | `users`, `auth_tokens` (invite / reset / emailed MFA codes), `audit_log` |
| Projects & donations | `projects`, `donations` (recorded by staff, not processed), `donation_pledges` (quick donations from `/donate/quick`) |
| Field data | `field_entries`, `field_photos` (one row per photo, each with its own consent) |
| Inquiries & CRM | `inquiries`, `inquiry_pillars`, `inquiry_support_types` |

Plus `session` for logins (infrastructure, not in the ERD). Project slugs in `db/seed-projects.sql` must match the project ids in `public/field/options.json`.

Set and export `DATABASE_URL` for these commands. The database user needs access to the `srca` schema. Use database TLS for a remote deployment. With `NODE_ENV=production`, inquiries require a working database.

| Setting | Purpose |
| --- | --- |
| `SRCA_CONTACT_NAME` | Approved public contact name, also assigned to new inquiries |
| `SRCA_CONTACT_ROLE` | Public contact role |
| `SRCA_CONTACT_EMAIL` | Approved public email address |
| `SRCA_RESPONSE_TIME` | Approved follow-up wording |

## Prototype behavior

- Home explains the three pillars and offers direct inquiry paths for donors, funders, and partners.
- About includes the association’s history and an accountability section. Add approved board, registration, partner, and reporting details there when available.
- Give Now (`/donate/quick`, linked from **Become a Donor** and the Donate page) takes an amount (preset or custom), one-time or monthly, a pillar or "where it's needed most", and the donor's name and contact details. It saves a `Pending` row in `donation_pledges`; nobody is charged. Staff see these under **Admin → Quick Donations**, where admins mark each one `Received` or `Cancelled`. To take payments, create a Stripe Checkout Session in the `POST /donate/quick` handler (`routes/public.js`, marked `STRIPE:`), store its id in `payment_reference`, and let a Stripe webhook mark the pledge `Received`.
- Inquiry uses a single form with type-specific fields. PostgreSQL saves the inquiry as `New` and stores its pillar and support choices in the same transaction. The screen confirms successful receipt. If the contact name matches a staff account's full name, new inquiries get that person as owner. Email acknowledgments, staff notifications, and overdue follow-up tracking require the team's staff workflow.
- Home's "Measurable Impact" numbers are calculated from approved field entries (`getPublishedResults` in `db/store.js`): people served in Education entries, and each business's latest approved headcount. Numbers with no data yet keep the figures built into `lib/results.js`.

The coast image is an AI-generated landscape for the design prototype. Replace it with an approved photo from the client before publishing. The palm logo is editable at `public/images/palm.svg`.

## Design references

The Monday MoSCoW table prioritizes the public site, Home, accountability, contact, and an inquiry form. The Five Whys points to unclear responsibility and response standards for supporter inquiries. The contact card, database owner field, and receipt make those parts of the journey visible. Ask about a pillar on the inquiry form to start a discussion about how support could be used.

AI assisted with the prototype design, implementation, verification, and illustrative photography. The team provided the client brief, Monday analysis, wireframes, and design choices.

## Field app (staff)

An offline-first progressive web app for SR&C field staff. `/field` is only a download page, linked from the **Install the Field App** button on the logged-in **Field App** tab (`/field-app`, `routes/portal.js`; override with `FIELD_APP_URL`): staff install from there ("Install the app", or Share → Add to Home Screen on iPhone). The app itself is `/field/app` and only runs once installed; opened in a normal browser tab it sends people back to the download page, so nobody records entries in a tab that could be closed or (on iPhone) have its data cleared. For laptop testing outside production, use `/field/app?dev=1`.

The app follows the brief's "Field entries" table: entry type (visit, people served, business metrics, story), project or business, pillar, date, automatic GPS, metrics, photos and stories with consent, and a note. A ☰ menu switches between **New entry** and **Recent & sync**: the last 30 days, "Just mine" or "All entries", each with its sync status (waiting / edits pending sync / needs your choice / synced) and review status (pending / approved / rejected), plus a big SYNC button. Any entry can be edited (type, photos, consent and GPS stay as recorded); an edit sends the entry back for review.

Sync goes both ways: the phone sends new entries, photos and edits, then pulls the team's changes from the last 30 days (text only, no photos, to keep data costs down). Every edit carries the version it started from. If someone else changed the entry first, the server refuses it (409) and the phone shows both versions side by side so the staff member chooses per field, as the brief requires ("nothing is lost silently; staff see both versions and choose").

Everything saves on the phone first and syncs when there's signal.

The field app's tables (`field_entries`, `field_photos`) are part of `db/schema.sql`. Until the app is tied to a login, the name typed in the app ("Your name") must match exactly one active staff account, typed as "first last" or "first middle last" (any capitals); otherwise the server refuses the entry and the phone shows why. The pillar comes from the project, so the app's pillar choice is ignored by the database.

Without `DATABASE_URL`, development keeps synced entries in memory (wiped on restart). In production a database is required.

- `field.js` — routes for the app, its service worker, and the sync API (`POST`/`PUT`/`GET /api/field-entries`, `POST /api/field-entries/:id/photos`)
- `db/field-store.js` — saves to `srca.field_entries` and `srca.field_photos`, turning the phone's project slugs and names into ids and back
- `public/field/gate.js` — sends browser-tab visits back to the download page (a file, not inline, because the site's CSP blocks inline scripts)
- `views/field-install.ejs` — the download page; `views/field.ejs` — the app; `views/partials/field-head.ejs` — install tags
- `public/field/` — `app.js` (screen), `sync.js` (offline queue + sync), `sw.js` (service worker), `field.css`, `options.json` (projects; the server validates against it), `manifest.json`, `icons/`
- `/admin/field-entries` — temporary page showing what synced; needs an admin/editor/viewer login (open on a laptop with no database). `GET /api/field-entries` (which returns staff notes and stories) still has **no login** and must get one before deploying.
- The site's `Permissions-Policy` turns geolocation off everywhere; `field.js` turns it back on for `/field` pages so GPS capture works.

How sync avoids losing or duplicating entries: each entry and photo gets an id on the phone (`crypto.randomUUID()`) and is saved to IndexedDB before any network call. The server ignores ids it already has, so resending is always safe. Photos are shrunk on the phone and uploaded one per request.

**After changing any file in `public/field/`, bump `CACHE` in `public/field/sw.js` (`field-v10` → `field-v11`)** or installed apps keep the old version.

Photos are written to `uploads/field/` (gitignored). Beanstalk wipes local disk on deploy, so these move to S3 before launch. Approving entries needs the admin review screen (it sets `status`, `reviewed_by`, `reviewed_at`).

Testing on the Android emulator: run `adb reverse tcp:3000 tcp:3000`, then open `http://localhost:3000/field` in the emulator's Chrome and install the app.
