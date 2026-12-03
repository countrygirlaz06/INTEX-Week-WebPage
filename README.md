# Solomon Rise & Care Association

Three public prototype pages built with Node.js, Express, EJS, and PostgreSQL.

## Run locally

```sh
npm ci
npm start
```

Open `http://localhost:3000`. With no database configured, development runs in demo mode and discards form submissions. Use sample details when testing. The port defaults to 3000 and can be set with `PORT`.

## Connect PostgreSQL

The database is the 13-table design from the IS 402 ERD ([`db/erd.png`](db/erd.png)) plus `donation_pledges` for online gifts and `schedule_hours` / `appointments` for booking calls, all in one `srca` schema (`db/schema.sql`). Run these once against a development database before starting the app (each is safe to re-run):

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
| Projects & donations | `projects`, `donations` (recorded by staff, not processed), `donation_pledges` (gifts from the `/donate` form; status updated by Stripe) |
| Scheduling | `schedule_hours` (weekly call hours, Mon–Fri 9–5 to start), `appointments` (one booked call per inquiry; a partial unique index blocks double-booking a slot) |
| Field data | `field_entries`, `field_photos` (one row per photo, each with its own consent) |
| Inquiries & CRM | `inquiries`, `inquiry_pillars`, `inquiry_support_types`, `inquiry_views` (who has opened which inquiry, for notifications) |

Plus `session` for logins (infrastructure, not in the ERD). Project slugs in `db/seed-projects.sql` must match the project ids in `public/field/options.json`.

Set and export `DATABASE_URL` for these commands. The database user needs access to the `srca` schema. Use database TLS for a remote deployment. With `NODE_ENV=production`, inquiries require a working database.

| Setting | Purpose |
| --- | --- |
| `SRCA_CONTACT_NAME` | Approved public contact name, also assigned to new inquiries |
| `SRCA_CONTACT_ROLE` | Public contact role |
| `SRCA_CONTACT_EMAIL` | Approved public email address |
| `SRCA_RESPONSE_TIME` | Approved follow-up wording |

## Staff overview

With a database configured, admin, editor and viewer accounts open `/admin` after signing in. The overview links to both inquiry follow-up and employee field work:

- `/admin` shows new inquiries, unassigned inquiries excluding closed ones, pending field entries, active employee accounts, five open inquiries, five recent field submissions and up to ten active/invited employees.
- `/admin/inquiries` filters the newest 100 matching inquiries by status, unassigned ownership and closed exclusion. Open a contact to see their message, interests, assigned owner and contact details. Admins can assign an owner (any active admin, editor or viewer) and change the status from the contact page; the change is recorded in the activity log. **Edit details** (`/admin/inquiries/:id/edit`, admins only) corrects what was submitted, using the same fields and checks as the public form; the activity log records which fields changed. Admins can also pick an owner straight from the Inquiry CRM list (the inquiry's status is left as it is). The public form no longer asks for a middle name; middle names already stored are kept. Editors and viewers see the page read-only. Admins can write and send replies from the inquiry page and see the send outcome in the Activity Log. The sidebar **Notifications** button turns green with a count of `New` inquiries *you* have not opened yet (`inquiry_views`, one row per person per inquiry): opening an inquiry takes it off your bell only, like unread email. It links to the Inquiry CRM filtered to new inquiries. The sidebar stays pinned while the page scrolls. The **Activity Log** filters by event, person (who acted or was acted on) and date range, in Solomon Islands time. **Field Entries** shows who approved or rejected each entry and when.
- **Inquiry CRM details.** Filter by search (name, email, organization), type, status, pillar, owner (Mine, Unassigned or a person), *exclude closed* and *no response in 5 business days* (still `New` five weekdays after it arrived, Solomon Islands calendar; moving it to Contacted counts as the response). A banner on the CRM and a card on the overview count those. Admins and editors add **notes** (`inquiry_notes`; the author or an admin can delete one) and **additional contacts** (`inquiry_contacts`; name plus an email or phone) on each record; viewers read them. **Repeat submitters** are matched by email, ignoring case: the list shows "N from this email", the record lists their other inquiries, and a new inquiry from a known email goes to whoever owns their latest one. **Export CSV** (admins only) downloads every inquiry matching the current filters, with notes and contacts; cells that start like a formula are prefixed with `'` so Excel won't run them, and each export is written to the activity log (`crm_exported`, with the filters and row count).
- `/admin/field-entries` shows a **Pending review** section first (oldest received first), followed by an **Approved** table (newest received first). Status is represented by the section, rather than a repeated column. Rejected entries remain in a collapsed section below. Each row contains the project/type, recorder, received time and one key figure. **More** expands photos and consent, notes, location and type-specific details in place; it also works as a link to `/admin/field-entries/:id` without JavaScript. Overview summaries link to the same full-entry pages. On the full-entry page, admins can **Approve**, **Reject**, or move an entry back to **Pending review**; the reviewer and time are saved and the decision is recorded in the activity log. Only approved entries count toward public results, and a later edit from the phone sends the entry back to Pending review.
- `/admin/users` lists all accounts with **Recent** (newest created first) selected by default. Search by name, email or organization, filter by account type/status, or choose a different sort. **Manage** edits email and account type in the same row. The save icon saves both fields without navigating; **Cancel** discards edits. The trash icon on the left disables the account after confirmation, preserving its history; disabled accounts show an enable icon. Editors and viewers have a read-only list. With JavaScript disabled, Manage opens `/admin/users?edit=:id` on the same page and saves through a normal form. Older `/admin/users/:id/manage` links redirect there.
- **Create account** is a button above the list leading to `/admin/users/new`; validation stays on that form, and a successful save returns to the filtered Users page. Names are stored as `first_name`, optional `middle_name`, and `last_name`; creation asks for these separately, and the list displays their combined name with the optional phone below the email. Selecting a recent inquiry fills the matching name, phone, and email fields.
- On mobile, the hamburger opens the staff navigation drawer. The SR&C logo opens the website navigation drawer from the left. Both support keyboard focus, Escape, backdrop clicks and close buttons. Desktop navigation is retained; without JavaScript the normal links remain available.
- Account saves update both fields atomically, reject duplicate emails, and record changes in the audit log. A stale form asks the admin to review the latest saved values before resubmitting. Email changes invalidate outstanding account links; identity or role changes sign out other sessions. Admins cannot change their own account type. No email is sent by saving a record.
- `/admin/activity` retains the audit log. Employee accounts continue to use `/field-app` rather than gaining access to other people's inquiries.

The dashboard uses the current split-name columns in `db/schema.sql`, including for searching, sorting, and displaying inquiry contacts. It does not require legacy `users.full_name` or `inquiries.contact_name` columns. `CREATE TABLE IF NOT EXISTS` does not upgrade an older database: an existing database with those legacy columns needs a separate, reviewed name-data migration before running this version. Dashboard timestamps use Solomon Islands time. Counts reflect the stored status; no overdue or reply-time metric is inferred.

Run the admin integration checks against an **empty, disposable PostgreSQL database**, separate from the application database:

```sh
ADMIN_TEST_DATABASE_URL=postgres://localhost/srca_admin_tests npm run test:admin
```

The suite refuses databases with an existing `srca` schema. It creates the schema and synthetic records inside a transaction and rolls everything back. It checks SQL totals and filters, role restrictions, CSRF protection, escaped inquiry content, missing records and empty states.

## Email

`lib/mailer.js` sends every email through Amazon SES (set `SES_REGION` and `MAIL_FROM`; the server's IAM role signs the request, so there is no email password) or any SMTP server (`SMTP_*`). With neither, development prints each email in the console and production logs only the subject and a masked recipient, never the body. Courtesy emails never block a page: a failure is logged and the visitor carries on.

| Email | Sent when | To |
|---|---|---|
| Account invitation | An admin creates an account or resends the invite | The new user |
| Password reset link | Someone uses Forgot password | The account email (the page answers the same either way) |
| Sign-in code | Correct password, and `MFA_EMAIL` covers the account | The user |
| Password changed | A user changes or resets their password | The user |
| Inquiry received (with the booked call, if any) | Inquiry form submitted | The person who wrote in (reply-to: SR&C contact) |
| Inquiry reply | An admin selects **Send reply** after reviewing the message | The inquiry’s saved email address (reply-to: SR&C contact) |
| New inquiry alert (name and type only) | Inquiry form submitted | The inquiry's owner, else `STAFF_ALERT_EMAIL` |
| Inquiry assigned | An admin makes someone else the owner | The new owner |
| Call cancelled | An admin cancels a booked call | The person who booked it |
| Gift thank-you | Stripe confirms payment (webhook or thank-you page, whichever is first; sent once) | The donor |

**Sign-in codes (MFA).** `MFA_EMAIL=staff` asks admin, editor, viewer and employee accounts for a 6-digit code after their password (`all` adds partners, funders and donors). Codes last 10 minutes, work once, are stored only as a hash in `auth_tokens` (purpose `mfa`), and a new code cancels the old one. Five wrong codes send the person back to the password step. Every code sent, wrong try and sign-in is in the activity log. Within the roles `MFA_EMAIL` covers, each account's `mfa_required` setting (on by default) decides: an admin can turn it off or on per person on Users & Roles (logged as `user_mfa_changed`), but never turn off their own. `MFA_EMAIL=off` turns codes off for everyone whatever that setting says. It is off by default so a server without working email cannot lock staff out; turn it on after a test invite arrives.

## Call scheduling

The public inquiry form has an optional **Schedule a call** button. It lists open 30-minute times in Solomon Islands time (each also shown in the visitor's own time zone), from one day ahead up to two weeks out. The chosen time is saved with the inquiry in one transaction; a unique index on booked times means two people cannot book the same slot, and the second person is asked to pick again. The thank-you screen confirms the booked time.

**Spam protection and rate limits on the inquiry form.** A hidden *website* field catches bots that fill in every box. Each visitor (by IP; `trust proxy` makes this the real visitor behind CloudFront and the load balancer) can send at most 5 inquiries an hour (`INQUIRY_HOURLY_LIMIT`; a form returned with errors doesn't count) and 30 tries of any kind per 15 minutes. Past that, the form comes back with a 429, a polite message and their answers kept. Tested by `npm run test:inquiry` (no database needed).

`/admin/calendar` shows booked calls two weeks at a time. Use **List View** or **Calendar View** and select a name to open the inquiry. Admins open **Update Call Hours** within either view and can save on the current page. Editors and viewers can see both views. Booked calls also appear on the inquiry page and in the sidebar notifications.

This uses two tables in `db/schema.sql`, `schedule_hours` and `appointments`. Re-run `db/schema.sql` on an existing database before deploying this version; it only adds what is missing and keeps edited hours.

## Staff AI summary and search

Overview, Field Entries and Inquiry CRM have a **Summary** control beside Refresh. It expands an inline panel above the stats or filters. The first opening generates short summary bullets with source links. Use the circular refresh button next to Close to generate a fresh summary. **Sort Records** accepts searches such as “pending entries received last week” and shows results below the summary. Use Summary or Close to collapse the panel. Inquiry CRM respects the current status, owner, and open filters during AI searches.

Set `OPENAI_API_KEY` as a server environment secret, and optionally `OPENAI_MODEL` (default `gpt-4.1-mini`, which must support structured outputs through the OpenAI Responses API). On Elastic Beanstalk, use an environment property backed by Secrets Manager. Do not put the key in a page, browser script or commit. Missing configuration produces an actionable message; ordinary lists and filters continue to work. No schema migration or new dependency is needed.

`POST /admin/ai` accepts JSON with `_csrf`, `page` (`overview`, `field-entries` or `inquiries`), `action` (`summary` or `search`), optional `query` (up to 500 characters), and optional inquiry `filters`. It requires the existing admin/editor/viewer session, a completed password setup, and CSRF token. Requests are read-only and limited to 12 per user per five minutes per app instance. Each provider request has a 25-second timeout. The API key stays on the server; responses are not cached and provider requests use `store: false`.

Example request body, sent with the signed-in browser's session cookie:

```json
{"_csrf":"<token from the page>","page":"field-entries","action":"search","query":"Pending entries received last week"}
```

For bullets, use `"action":"summary"` and omit `query`. The response contains `bullets` with verified source-record keys, `records` with local detail links, `selection` describing applied filters, `total`, `sampled`, and `generatedAt`. Searches return matching records without an extra paid summary call.

The model converts searches into an allowlist of status, entry/inquiry type, project, person, text, inclusive received-date range, and inquiry ownership/open filters. The server validates those filters and executes parameterized SELECT queries; the model cannot issue SQL, change review states, send messages or modify records. Unsupported or ambiguous requests ask for clarification. Dates use Solomon Islands time. Results show the interpreted filters so staff can check the search.

Summaries send aggregate status counts and at most 30 matching records per type to OpenAI. The panel states the sample size, full match count, and generation time. Names, field notes and up to 1,000 characters of inquiry messages may be processed by the provider; dedicated email/phone fields, photos, GPS, story bodies, passwords, tokens and session data are excluded. Free-text notes and messages can still contain personal details entered by staff or contacts. Review provider data-handling terms for your deployment; `store: false` is not a promise of zero provider retention. Record text is treated as untrusted data, references are checked against selected records, and output is rendered as plain text. Staff should verify the original records before acting on a generated summary.

Tests use synthetic data and a stubbed provider: no real API key, live record transmission, or paid request is needed. Run both `npm run test:ai` and the PostgreSQL-backed `npm run test:admin` suite.

### Diagnose an OpenAI connection failure

In Elastic Beanstalk, confirm that `OPENAI_API_KEY` uses **Secrets Manager** as its source and the secret ARN as its value. The referenced secret should contain the plaintext key by itself. After changing the secret value, use an Elastic Beanstalk environment update or **Restart App Server(s)** to load it. [AWS secret refresh guide](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html#AWSHowTo.secrets.rotating-secrets)

Reproduce the failure once with synthetic data. A record search for `Find inquiries containing SRCA-connectivity-check` exercises a structured OpenAI request with a synthetic query. Use a sample record in a test environment to reproduce a failure specific to Summary or Generate AI Draft.

Find `[admin-ai] OpenAI request failed` in the environment's application logs. Use the CloudWatch group under `/aws/elasticbeanstalk/src-web-env/` when log streaming is enabled, or request recent logs from the environment's **Logs** tab. The line includes the operation, failure reason, and the OpenAI HTTP status, recognized error code, and request ID when available. Log entries omit keys, provider error messages, and inquiry content. [Elastic Beanstalk logs guide](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/using-features.logging.html)

| Log reason | What to check |
| --- | --- |
| `missing_key` or `invalid_key_format` | Beanstalk's secret binding and the plaintext value in Secrets Manager |
| `authentication` | Whether Beanstalk loaded the same active key used in a successful local test |
| `model_access` or `permission` | The deployed `OPENAI_MODEL`, project model access, and key permissions for the Responses API |
| `request_rejected` | The operation, error code, and parameter for the rejected request |
| `quota` or `rate_limit` | Quota, billing, or request limits for the key's OpenAI project |
| `network_error`, `timeout`, or `upstream_error` | Beanstalk outbound connectivity or a temporary provider failure |

## Inquiry replies

Open an inquiry as an admin and select **Reply by email** under **Contact & follow-up**. Write a reply manually or select **Generate AI draft**, then review the subject and message and select **Send reply**. The drafting request uses the inquiry type, areas of interest, up to 1,000 characters of its message, and the public program descriptions. Those descriptions give the model concrete options to offer in a follow-up. The app adds the greeting locally. The send uses the inquiry’s current email address and the configured `SRCA_CONTACT_EMAIL` as Reply-To. The Activity Log records the request, inquiry ID, staff member, and send outcome. Resubmitting the same form is blocked.

For the deployed app, choose **Sydney (ap-southeast-2)** in AWS. In Elastic Beanstalk, open **src-web-env → Configuration → Updates, monitoring, and logging → Edit → Environment properties**. Find `OPENAI_API_KEY` and note its secret ARN. If the property is missing, create a secret containing an OpenAI project API key in Secrets Manager, then add the Elastic Beanstalk property with **Source** set to **Secrets Manager** and **Value** set to the secret ARN. The instance role needs `secretsmanager:GetSecretValue` for that secret. Apply the configuration to load the value. [AWS environment secrets guide](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html)

Set `SES_REGION` to the region that holds the verified SES identity and `MAIL_FROM` to a sender on that identity. The instance role signs SES requests and needs `ses:SendEmail`. In SES, check **Account dashboard** for production access so staff can reply to unverified inquiry addresses. After a send, the confirmation shows when Amazon SES accepted the reply. The Activity Log records the mail transport and stores the SES message ID when available. The recipient can confirm inbox delivery.

## AI inquiry triage and donor updates

Both features use the same OpenAI setup as the summary and reply drafts: the **OpenAI Responses API** with `OPENAI_MODEL` (default **`gpt-4.1-mini`**), structured JSON output, `store: false`, a 25-second timeout, and the server-side `OPENAI_API_KEY`. The AI only suggests or drafts. Staff review everything, and nothing an AI writes goes outside SR&C unless a person copies it into an email or newsletter.

Before deploying, run the new tables on production. `db/schema.sql` is safe to re-run, or run just the `inquiry_triage` and `inquiry_triage_overrides` blocks:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema.sql
```

### Inquiry triage

When the public inquiry form saves an inquiry, the server runs triage **after** saving it and sending the usual emails. The visitor's request never waits for triage or fails because of it. The AI suggests:

- **Type**: one of the inquiry types.
- **Pillars**: education, basic needs and/or job creation.
- **Likely value**: high, medium or low, with a one-line reason.
- **Spam flag**: with a reason.
- **Owner**: chosen from active admin, editor and viewer accounts.

The model's answer is checked against those allowed values, and the owner key it returns is mapped back to a real account on the server.

On the inquiry page, the **AI Triage** panel shows the suggestion next to the staff decision. Admins can **Accept Suggestion**, open **Change** to set their own values, or use **Run Triage** / **Run Triage Again** (for older inquiries, or after an outage; at most 12 per admin per 5 minutes). The AI's suggestion (`ai_*`) and the staff decision (`staff_*`) are stored separately in `srca.inquiry_triage`. Each value staff set differently from the suggestion goes into `srca.inquiry_triage_overrides`, and the Activity Log records `inquiry_triage_run` and `inquiry_triage_reviewed` (including the overridden fields). Choosing an owner in triage assigns the inquiry to that person, using the same email notice as **Owner & Status**. Choosing no owner keeps the current one. For admins, Inquiry CRM shows **AI triage suggestions accepted: X of Y** reviewed inquiries, with a per-field breakdown. A new run of triage replaces the old suggestion and needs a fresh review.

**Sent to OpenAI:**

- The type and pillars the person chose, and the support they offered.
- Organization, role, country, giving range and university program.
- Up to 1,500 characters of the message.
- For each possible owner: first name, role, number of open inquiries, and the inquiry types they usually own.

**Not sent:** the person's name, email, phone or region; staff last names or emails; notes; contacts; any field data or photos. The message is free text, so it can still contain whatever the sender typed.

**When the AI is unavailable** (no key, an outage, quota, timeout or an invalid answer), the inquiry is saved and emailed as normal. Triage is stored as unavailable, and the panel says **AI triage unavailable** with the reason. Staff classify and assign the inquiry by hand, and can press **Run Triage** later.

**Accuracy test:** `scripts/triage-eval-samples.js` holds 34 realistic, made-up inquiries with the labels staff would expect, covering every type and pillar and including 7 spam or prompt-injection messages. `OPENAI_API_KEY=... npm run eval:triage` runs each one through the same prompt and validation the app uses. It prints accuracy per field (type, pillars, value, spam, owner) and spam catches and false alarms, then writes `docs/ai-triage-eval.md`. Use `--limit=5` for a quick check or `--no-write` to only print. Without a key, it only checks the sample set. One full run is 34 small requests, about US$0.03.

### Donor update drafts

**Donor Update** in the staff navigation (`/admin/donor-update`, admins and editors) works on a chosen period, which defaults to last month and can be up to 366 days. The server gathers field entries in that period that meet all of these conditions:

- The entry is **Approved**.
- Its project is published.
- Story consent hasn't been withdrawn.

From those entries, the server computes the figures itself:

- Reports.
- Projects.
- People served.
- Site visits.
- People employed, from each business's latest report.
- Hours worked.
- Business revenue in SBD.

Each figure is calculated overall and per project. The **Figures** table lists every figure with links to each source entry (`/admin/field-entries/:id`). Consented stories are listed with links to their entries.

**Draft with AI** sends only the figures, by reference ID (`F1`, `F2`, …), plus project names and pillars and up to 8 consented story texts (`S1`, …). The model must cite figures as `[F3]` and never write numbers itself. The server rejects any unknown reference and substitutes its own computed value, so the model cannot invent a figure. In the preview, every figure links to its source entries. A number the model typed anyway is highlighted as **not linked to a source** for staff to check. Staff edit the plain-text version in the text box and **Copy Text**. Nothing is stored or sent, and the Activity Log records `donor_update_drafted` (period and counts only).

**Sent to OpenAI:** the period dates, figure labels and values, project names and pillars, and the text of stories whose consent is on record and not withdrawn. Story text can include a first name if it is part of the consented story.

**Not sent:** the names of who gave consent, entry IDs, GPS, photos, notes, pending, rejected or withdrawn entries, unpublished projects, and staff names or emails.

**When the AI is unavailable**, the page says **AI drafting unavailable** and still shows every figure and story with its source links, so staff can write the update themselves.

### Monthly cost estimate (gpt-4.1-mini)

At **US$0.40 per million input tokens and US$1.60 per million output tokens** (gpt-4.1-mini list price at the time of writing; confirm current prices on [OpenAI's pricing page](https://openai.com/api/pricing/)), SR&C's volume is about 100 inquiries a month plus a few donor updates:

| Feature | Volume / month | Tokens per call (in / out) | Cost |
| --- | --- | --- | --- |
| Inquiry triage | 100 inquiries + ~50% re-runs = 150 | ~1,500 / ~150 | 150 × (1,500 × $0.40 + 150 × $1.60) / 1M ≈ **$0.13** |
| Donor update drafts | 4 drafts (including re-drafts) | ~4,000 / ~800 | 4 × (4,000 × $0.40 + 800 × $1.60) / 1M ≈ **$0.01** |
| Reply drafts (existing) | 100 | ~1,000 / ~400 | 100 × (400 + 640) / 1M ≈ **$0.10** |
| Summaries and searches (existing) | ~300 | ~6,000 / ~300 | 300 × (2,400 + 480) / 1M ≈ **$0.86** |

That totals about **US$1.10 a month**. Set a small monthly budget limit (for example US$5) on the OpenAI project, so a spike or misuse can't run up a bill. If the limit is hit, the app treats it like any other outage: triage is marked unavailable, and the donor update shows its figures without a draft.

## Impact Map

`/impact-map` uses [Leaflet](https://leafletjs.com/) (npm `leaflet`, served from `/assets/vendor/leaflet`) with OpenStreetMap tiles, so visitors can zoom from the whole country down to town and village names. Numbered markers show projects per island and filter the **Projects by Area** list; from zoom 9 they become one pin per project area with a popup. Pin positions are approximate area centres set in `lib/publicWork.js` (`LOCATIONS`), not addresses. The CSP allows images from `https://tile.openstreetmap.org` for the tiles; visitors' browsers request them directly, under the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/). Without JavaScript, or if Leaflet fails to load, the page shows the original static map and marker links.

## Prototype behavior

- Home explains the three pillars and offers direct inquiry paths for donors, funders, and partners.
- About includes the association’s history and an accountability section. Add approved board, registration, partner, and reporting details there when available.
- Donate (`/donate`) is the giving form itself: an amount (preset or custom), one-time or monthly, a pillar or "where it's needed most", and the donor's name and contact details. It saves a `Pending` row in `donation_pledges`, then sends the donor to **Stripe Checkout** (Stripe's hosted page, so card details never touch our server; monthly gifts become Stripe subscriptions). The thank-you page (`/donate/received`) confirms the payment with Stripe, and the signed webhook `POST /stripe/webhook` does the same in the background, marking the pledge `Received` (or `Cancelled` if the checkout expires). Code: `lib/stripe.js` and the `/donate` routes in `routes/public.js`. Settings: `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (Beanstalk environment secrets). Without them the form still saves the pledge and staff send a payment link. Staff see every gift under **Admin → Donations**. The old `/donate/quick` address redirects to `/donate`.
- Inquiry uses a single form with type-specific fields. PostgreSQL saves the inquiry as `New` and stores its pillar and support choices in the same transaction. The screen confirms successful receipt. If the contact name matches a staff account's full name, new inquiries get that person as owner. The person gets a confirmation email and the owner (or `STAFF_ALERT_EMAIL`) gets an alert; see **Email**. Overdue follow-up tracking is not built.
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
- `/admin/field-entries` — Pending review and Approved sections with expandable details; needs an admin/editor/viewer login (open on a laptop with no database). `GET /api/field-entries` (which returns staff notes and stories) still has **no login** and must get one before deploying.
- The site's `Permissions-Policy` turns geolocation off everywhere; `field.js` turns it back on for `/field` pages so GPS capture works.

How sync avoids losing or duplicating entries: each entry and photo gets an id on the phone (`crypto.randomUUID()`) and is saved to IndexedDB before any network call. The server ignores ids it already has, so resending is always safe. Photos are shrunk on the phone and uploaded one per request.

**After changing any file in `public/field/`, bump `CACHE` in `public/field/sw.js` (`field-v10` → `field-v11`)** or installed apps keep the old version.

Uploaded field and Site Content photos can use a private S3 bucket while PostgreSQL keeps consent and photo metadata. The app can still read legacy database blobs while existing photos are copied and verified. See the [S3 migration and Beanstalk setup guide](docs/s3-photo-migration.md). Approving entries in the admin review screen sets `status`, `reviewed_by`, and `reviewed_at`.

Testing on the Android emulator: run `adb reverse tcp:3000 tcp:3000`, then open `http://localhost:3000/field` in the emulator's Chrome and install the app.
