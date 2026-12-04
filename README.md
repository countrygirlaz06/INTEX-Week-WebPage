# Solomon Rise & Care Association (SR&C) Website

The public website and staff tools for SR&C, a charity working in the Solomon Islands on three programs: **Education**, **Basic Human Needs** and **Job Creation**.

- **Live site:** https://solomonrisecare.org
- **Built with:** Node.js, Express, EJS templates and PostgreSQL, hosted on AWS Elastic Beanstalk (Sydney region)
- **Step-by-step staff help:** [Admin Guide](docs/admin-guide.md) · **Server and database tasks:** [Runbook](docs/runbook.md)

This README explains what every part of the site does and how to use it. The two guides above have more detailed, click-by-click instructions. Signed-in staff can also open both guides from **Admin → Resources**.

---

## 1. The public website

Anyone can use these pages. No account is needed.

| Page | What it's for |
| --- | --- |
| **Home** (`/`) | SR&C's mission, the **From the Field** numbers for the last 30 days, the three programs, latest news, and ways to get involved |
| **Our Work** (`/our-work`) | Each program, its projects and businesses, and its results. Each project has its own page. |
| **Impact Map** (`/impact-map`) | A zoomable map of where SR&C works, with photos and details from approved field reports |
| **Stories** (`/stories`) and **News** (`/news`) | Stories of people SR&C works with (always shared with consent), and news updates |
| **About** (`/about`) and **Accountability** (`/accountability`) | Who SR&C is, the founders, how results are counted, and organization details |
| **Donate** (`/donate`) | Give online |
| **Inquire** (`/inquiry`) | Get in touch, and optionally book a call |

**How to donate.** Choose an amount, one-time or monthly, and which program to support ("where it's needed most" is an option). Enter your name and email, then continue to **Stripe** to pay. Card details are handled by Stripe and never reach SR&C's server. A monthly gift becomes a Stripe subscription. The donor gets a thank-you email, and staff see the gift under **Admin → Donations**.

**How to send an inquiry.** Pick what describes you (donor, funder, community or business partner, university, volunteer or other), fill in the fields for that type, and send. To talk to someone, click **Schedule a Call** and choose an open 30-minute time. Times are shown in Solomon Islands time and in your own time zone, from one day ahead up to two weeks out. You get a confirmation email, and the inquiry goes to SR&C's staff.

**How the Impact Map works.**
- Only field reports approved by staff appear on it.
- Use the area buttons (**All Areas · Honiara · Guadalcanal · Makira**) or click a numbered marker to filter the list below the map. Zoom in to see a pin for each project.
- Pins show roughly where the latest approved report was made, rounded to about 1 km, so no one's home is pinpointed. A report with no usable GPS uses the project's usual area.

---

## 2. Accounts and who can do what

Click **Log In** at the top right. Staff may be asked for a **6-digit code** sent to their email after their password (this is two-step sign-in, also called MFA). **Forgot your password?** emails a reset link that works for one hour.

| Account type | Where they land | What they can do |
| --- | --- | --- |
| **Admin** | Admin area | Everything below, plus replying to inquiries, approving field entries, managing users, call hours and donations |
| **Editor** | Admin area | Edit and publish website content, add inquiry notes, withdraw consent, draft donor updates |
| **Viewer** | Admin area | Read-only access to the admin area |
| **Employee** | Field App tab | Install and use the Field App |
| **Partner / Funder / Donor** | Their portal (`/portal`) | See their payment history and the projects they've supported |

See the [Admin Guide's permissions table](docs/admin-guide.md#who-can-do-what) for the full list.

---

## 3. The staff admin area (`/admin`)

The left-hand menu holds every staff page. On a phone, a green **Admin** bar under the header shows the page you're on: tap it to switch pages. All times in the admin area are Solomon Islands time.

### Overview and notifications
- **Overview** shows inquiries that need follow-up, the latest field entries and employee activity.
- **Notifications** turns green with a count of **New** inquiries you haven't opened yet. Opening an inquiry clears it from your own count only.
- **Summary** (on Overview, Field Entries and Inquiry CRM) writes a short AI summary with links to the records. **Sort Records** finds records from a plain-English search like "pending entries from last week". Always check the real records before acting on either.

### Inquiry CRM (`/admin/inquiries`)
- **Find:** search by name, email or organization. Filter by type, status, program and owner, and tick **Exclude closed** to hide finished conversations. A banner flags inquiries still **New** after 5 business days.
- **Work an inquiry:** open it to see the message, any booked call and the person's other inquiries. Then:
  - **Owner and status (admins):** in **Owner & Status**, click **Update**. Statuses run **New → Contacted → In conversation → Partner/Donor → Closed**. The new owner gets an email.
  - **Reply (admins):** click **Reply by Email**, optionally **Generate AI Draft**, then edit and click **Send Reply**. Nothing is ever sent automatically.
  - **Notes and extra contacts (admins and editors):** notes are staff-only. Extra contacts are other people at the same organization.
  - **AI Triage (admins):** suggests a type, programs, likely value, a spam flag and an owner. Accept it, or change it.
  - **Edit Details (admins):** fixes typos in what was submitted.
- **Export CSV** (admins) downloads every inquiry matching your filters, including notes and contacts. Keep the file private.

### Calendar (`/admin/calendar`)
- The **week view** shows each day's call hours in green and booked calls as dark blocks. Use **‹ Today ›** to change weeks, or **List** for a two-week list.
- Click a call to see who booked it, then **Open Inquiry**. Admins can also **Cancel Call**: the visitor gets an email and the time opens up again.
- **Edit Call Hours** (admins): switch each day on or off, set start and end times, and click **Save Hours**. Visitors book 30-minute calls, at least 24 hours ahead and up to 14 days out.

### Field Entries (`/admin/field-entries`)
- Entries from the Field App arrive under **Pending review**. Click **More** to check photos, consent, numbers and location.
- **Approve** or **Reject** (admins). Only approved entries count on the public site (home page numbers, program results, Impact Map). An edit from the phone sends an entry back to Pending review.
- **Make a Public Story** turns an approved story into a draft in Site Content, keeping its consent record.
- **Withdraw Story Consent** or **Withdraw Photo Consent** (admins and editors) takes the story or photo off the public site straight away.

### Site Content (`/admin/site`), editing the website
- **Content types:** pages, programs, projects and businesses, stories, news updates and headline figures.
- **Edit:** open an item and change the words or photos. Changes **save automatically as a draft**. Click **Preview** to see the real page, then **Publish** to make it live. Nothing changes on the site until you publish.
- **New:** create a news update, story or project. Approved field stories appear under **Ready to Share from the Field**.
- **Photos:**
  - Upload to the **Photo Library**, with a description for screen readers and a consent record if anyone can be recognised.
  - Pick a photo in the editor with **Browse photos**.
  - For stories and news, **drag the photo in its preview box and use Zoom** to frame it. The box is the same shape as the story card, so what you see is what visitors see. **Reset** goes back to the default.
- **History:** compare earlier versions and restore one into your draft.
- **Hide from website / Delete:** take an item off the site without losing it, or remove a draft or hidden item.
- **Consent:** stories need who gave consent and when before they can be published. A story about a child also needs a parent's or guardian's consent.

### Donations, Donor Update, Users & Roles, Activity Log, Resources
- **Donations:** every online gift. Admins can **Update** a gift's status (Pending, Received, Cancelled).
- **Donor Update** (admins and editors): pick a time period to see approved results with a link to each source entry. **Draft with AI** writes a donor newsletter that can only quote those figures. Edit it, then **Copy Text**.
- **Users & Roles** (admins):
  - **Create Account** emails an invitation. The link lasts 72 hours.
  - **Manage** changes someone's email or account type. The trash icon disables an account but keeps its history.
  - The **Sign-in code (MFA)** switch turns the emailed code off or on for one person.
- **Activity Log:** sign-ins, account changes and staff actions. Filter it by event, person and date.
- **Resources:** the Admin Guide for all staff. Admins also see the Runbook, this README and the S3 photo storage setup guide.

---

## 4. The Field App (for field staff)

An app that installs on a phone and works **without signal**. Staff record visits, people served, business numbers, photos and stories with consent. Entries sync once the phone has signal.

1. **Install:** on the phone, open **https://solomonrisecare.org/field** in Chrome and tap **Install the App**. On an iPhone, use Safari, then **Share → Add to Home Screen**.
2. **Link:** open the app with signal and sign in once when asked. After that it works offline.
3. **Record:** choose the entry type, project and date (location is captured automatically). Add numbers, photos and a note, then tap **Save on This Phone**.
4. **Sync:** open **☰ → Recent & sync** and tap **SYNC**. The app also syncs on its own when the phone reconnects. If someone else edited the same entry, you choose which version to keep, field by field.

New entries arrive in **Admin → Field Entries** as Pending review.

---

## 5. For developers

### Run it locally
```sh
npm ci
npm start                            # http://localhost:3000
# or, with your settings in a .env file (copy env.example):
node --env-file=.env index.js
```
With no database set, the site runs in **demo mode**: pages work, but form submissions aren't saved. To use a database, run these once (each is safe to re-run), then start the app:
```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema.sql          # tables and starting data
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/seed-projects.sql   # SR&C's projects
node scripts/create-admin.js you@example.org "First Last"          # your first admin account
```

### Tests
```sh
npm run test:site      # Site Content rules (no database needed)
npm run test:inquiry   # inquiry spam protection and rate limits (no database needed)
npm run test:ai        # AI features, with a stand-in provider (no API key needed)
ADMIN_TEST_DATABASE_URL=postgres://.../empty_test_db npm run test:admin   # needs an EMPTY throwaway database
```

### Deploying
Every push to `main` runs the tests in GitHub Actions and, if they pass, deploys to Elastic Beanstalk. **Database changes are not automatic.** Run any new SQL against the live database first, from AWS CloudShell with `scripts/run-sql.js` (see [Runbook §3](docs/runbook.md)). Otherwise the live site may break.

### Settings
All settings are environment variables. They're listed with explanations in [`env.example`](env.example) and [Runbook §7](docs/runbook.md). The main ones:

| Setting | What it does |
| --- | --- |
| `DATABASE_URL` or `DB_*` | The PostgreSQL connection |
| `SESSION_SECRET` | Keeps logins secure (a long random value) |
| `SES_REGION`, `MAIL_FROM` | Sends email through Amazon SES. Without these, emails are only logged. |
| `MFA_EMAIL` | Emailed sign-in codes: `off`, `staff` or `all` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Online donations |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | AI summaries, search, triage and drafts. Everything else works without them. |
| `PHOTO_S3_BUCKET`, `PHOTO_S3_REGION`, `PHOTO_S3_WRITE` | Stores uploaded photos in private S3 (see [S3 setup](docs/s3-photo-migration.md)) |

### Where things live
| Path | What's there |
| --- | --- |
| `index.js` | App setup: security headers, sessions, and which route files load |
| `routes/` | Pages and form handlers: `public.js` (public site), `admin.js` (admin area), `site.js` (Site Content), `account.js` (login), `portal.js`, `donorUpdate.js`, `adminAi.js` |
| `field.js`, `public/field/` | The Field App and its sync API. **After changing anything in `public/field/`, bump `CACHE` in `public/field/sw.js`**, or installed phones keep the old version. |
| `lib/` | Shared logic: call scheduling, the CRM, Site Content, the Impact Map (`publicWork.js`, which also holds each project's map area), email, Stripe, AI, roles |
| `db/` | `schema.sql` (all tables in the `srca` schema), seed data, one-off migrations, the ERD (`erd.png`) and the 3NF normalization workbook (`normalization.xlsx`) |
| `views/`, `public/` | EJS page templates, and CSS, JavaScript and images |
| `docs/` | Admin Guide, Runbook and S3 setup guide |

When you change a stylesheet or script, bump its `?v=` number where it's loaded (usually `views/partials/head.ejs`) so browsers fetch the new copy.
