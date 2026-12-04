# SR&C Website: Operations Runbook

For whoever maintains **https://solomonrisecare.org** technically. Staff-facing how-tos are in [`admin-guide.md`](admin-guide.md).
Anything marked **(confirm)** could not be verified from the repo. Check it in the AWS console and remove the tag.

## At a glance

| Item | Value |
| --- | --- |
| Stack | Node.js (Express 5, EJS), PostgreSQL, `srca` schema |
| Hosting | AWS Elastic Beanstalk, application `Solomon-Rise-And-Care`, environment **`src-web-env`** |
| Region | **Sydney, `ap-southeast-2`** |
| Database | Amazon RDS PostgreSQL in a private subnet (instance identifier: `src-database`) |
| In front | CloudFront → load balancer → EB instances (`TRUST_PROXY_HOPS` defaults to 3) (confirm CloudFront distribution ID) |
| Health check URL | `/health` (returns `ok`) |
| Repo | `github.com/countrygirlaz06/INTEX-Week-WebPage` |
| Sessions | Stored in Postgres table `srca.session` (shared across instances, 8 h rolling) |
| Logs | EB **Logs** tab, or CloudWatch `/aws/elasticbeanstalk/src-web-env/` if streaming is on |

---

## 1. Deploy

Deploys are automatic: **push (or merge) to `main`** → GitHub Actions workflow **"Deploy to Elastic Beanstalk"** (`.github/workflows/`).

What it does:
1. Zips the repo, excluding `.git/`, `.github/`, `node_modules/`, `context/`, `.env*`.
2. Uploads it as an EB application version labelled with the **commit SHA**.
3. Deploys that version to `src-web-env`.

It uses the GitHub repo secrets `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. A separate workflow runs `npm run test:ai` and `npm run test:admin` on pull requests.

**Manual re-run:** GitHub → **Actions** → **Deploy to Elastic Beanstalk** → **Run workflow** (`workflow_dispatch`).

**Before deploying a version that changes `db/schema.sql`,** run the schema change first (section 3). Code that expects new columns will error until then.

**After any change in `public/field/`,** bump `CACHE` in `public/field/sw.js` (e.g. `field-v10` → `field-v11`), or installed phones keep the old app.

### Check health and logs
1. AWS console → region **Sydney** → **Elastic Beanstalk** → **Environments** → `src-web-env`.
2. **Health** should be **Ok** (green). Open the **Health** tab for per-instance detail.
3. **Events** tab: shows the deploy and any errors.
4. **Logs** tab → **Request logs** → **Last 100 lines** (or **Full logs**). App output is in `web.stdout.log`.
5. Or CloudWatch → **Log groups** → `/aws/elasticbeanstalk/src-web-env/...` (if streaming is enabled, (confirm)).
6. Smoke test: open `https://solomonrisecare.org/health`, the home page, and sign in at `/login`.
7. Under **Configuration → Load balancer → Processes**, set the app process's health check path to `/health` after the version that serves it is deployed. Use HTTP success code `200`. For a rollback to an older version that only served `/healthz`, switch the probe to `/healthz` first.

Useful log markers: `[admin-ai] OpenAI request failed`, `[field] ...`, `Stripe webhook failed`, `Could not send sign-in code`.

---

## 2. Roll back

Every deploy keeps its application version (labelled with the commit SHA).

**Console:**
1. Elastic Beanstalk → **Applications** → `Solomon-Rise-And-Care` → **Application versions**.
2. Select the last good version (match the SHA to `git log`).
3. **Actions** → **Deploy** → environment `src-web-env` → **Deploy**.
4. Watch **Events** until health is **Ok**.

**CLI:**
```sh
aws elasticbeanstalk update-environment --region ap-southeast-2 \
  --environment-name src-web-env --version-label <good-commit-sha>
```

Then fix forward on `main` with `git revert <bad-sha>`. Otherwise the next push redeploys the bad code.

Schema changes are not rolled back by this. `db/schema.sql` only adds things, so older code normally still runs against a newer schema.

---

## 3. Run `db/schema.sql` (and other SQL) changes

The RDS instance is private, so you must run SQL from inside the VPC.

**What the repo documents:**
- `db/schema.sql` is idempotent (`CREATE ... IF NOT EXISTS`, safe to re-run). It does **not** upgrade old columns. Renames need a separate reviewed migration.
- `scripts/run-sql.js` runs SQL files without `psql`. Each file runs in one transaction. It prompts for the password so it doesn't land in shell history. The script header says to run it "from AWS CloudShell inside the VPC".

**Option A: SSM Session Manager onto an EB instance** (what the team used; verified Dec 2026)
1. EC2 console → find an instance tagged `elasticbeanstalk:environment-name = src-web-env` → copy the instance ID.
2. **Connect** → **Session Manager** → **Connect** (or `aws ssm start-session --region ap-southeast-2 --target <instance-id>`).
3. Run `sudo -i` **on its own line first** (anything pasted after it on the same paste is swallowed). Then, at the root prompt, borrow the running app's database settings, so no password is typed or saved in history:
   ```sh
   PID=$(pgrep -f "node.*index.js" | head -1)
   while IFS= read -r line; do export "$line"; done < <(tr '\0' '\n' < /proc/$PID/environ | grep -E '^DB_')
   export PGHOST=$DB_HOST PGPORT=${DB_PORT:-5432} PGUSER=$DB_USER PGPASSWORD=$DB_PASSWORD PGDATABASE=$DB_NAME PGSSLMODE=require
   psql -v ON_ERROR_STOP=1 -q -f /var/app/current/db/schema.sql && echo SCHEMA OK
   ```
   `NOTICE: ... already exists, skipping` lines are normal (the schema only adds what's missing). The same trick with `grep -E '^OPENAI_'` runs `node scripts/triage-eval.js` from `/var/app/current`. Type `exit` twice when done.

**Option B: SSM Run Command** (confirm). Use **Systems Manager → Run Command → `AWS-RunShellScript`** against the EB instance with the same commands. You must pass `DB_PASSWORD` as an environment variable because the script can't prompt. Don't leave it in the command history. Prefer Option A.

**Option C: CloudShell in the VPC.** CloudShell → **Actions** → **Create VPC environment** (same VPC/subnet/security group that can reach RDS on 5432) → clone the repo → `npm ci` → same `run-sql.js` commands.

Rules:
- **Take a manual RDS snapshot first** (RDS → Databases → select → **Actions** → **Take snapshot**).
- Never run `db/sample-data.sql` in production.
- Run SQL **before** deploying code that depends on it.

---

## 4. Restore from an RDS backup

Automated backups are **enabled, kept 7 days** (checked Dec 3, 2026 in RDS → Databases → `src-database` → **Maintenance & backups**). They run daily in the 16:50–17:20 UTC window, and the database can be restored to any point in the last 7 days (latest restore time is a few minutes behind now). Daily snapshots show under RDS → **Snapshots** → **System**. A full restore test has not been done yet. A restore always creates a **new** instance. Nothing overwrites the old one.

1. RDS console → **Automated backups** (or select the DB → **Actions**) → **Restore to point in time**.
2. Choose **Latest restorable time** or a custom time just **before** the incident (UTC).
3. New DB identifier, e.g. `srca-db-restore-YYYYMMDD`. Use the **same** VPC, DB subnet group, security group, instance class and parameter group as the original. Keep **Public access: No**.
4. Wait for status **Available**, then copy the new **endpoint**.
5. Check the data. Connect via section 3 with `DB_HOST=<new endpoint>` and spot-check `srca.inquiries`, `srca.field_entries` and `srca.site_content`.
6. Repoint the app: EB → `src-web-env` → **Configuration** → **Updates, monitoring, and logging** → **Edit** → **Environment properties** → set `DB_HOST` (or `DATABASE_URL`) to the new endpoint → **Apply**. The environment restarts.
7. Smoke test (section 1). Keep the old instance (stopped or snapshotted) until you're sure, then delete it.
8. If the old instance was managed by any IaC or referenced elsewhere (alarms, Secrets Manager rotation), update those too (confirm).

Note: **field photos** and **Site Content photos** are both stored in the database (`srca.field_photos.bytes` and `srca.site_media`), so they survive deploys and are covered by RDS backups. (Photos uploaded before the Dec 3, 2026 change were on instance disk and were lost in a deploy; those entries show "lost in a server update".)

---

## 5. Rotate secrets (DB password, session secret, API keys)

Secrets live in **AWS Secrets Manager** and are bound to EB environment properties (**Source: Secrets Manager**, **Value: secret ARN**). The EB instance role needs `secretsmanager:GetSecretValue` on each secret.

### Database password
1. RDS → select DB → **Modify** → set a new master password (or, if RDS manages it in Secrets Manager, **Rotate secret immediately**) (confirm which setup is used).
2. Secrets Manager → the secret behind `DB_PASSWORD` → **Retrieve secret value** → **Edit** → paste the new password → **Save**. Skip this if RDS manages the secret.
3. EB → `src-web-env` → **Actions** → **Restart app server(s)** (or apply any config change) so the new value loads.
4. Smoke test sign-in.

### Session secret (`SESSION_SECRET`)
1. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
2. Update the secret / EB property → **Restart app server(s)**.
3. Effect: **everyone is signed out** (existing cookies no longer validate). Do it outside working hours in Solomon Islands time (UTC+11). Optionally clear old rows: `DELETE FROM srca.session;`

The app refuses to start in production without `SESSION_SECRET`.

### OpenAI / Stripe keys
Same pattern: update the value in Secrets Manager → restart the app servers.

---

## 6. Add or remove a staff user

**Normal way (admins, no tech needed):** `/admin/users` → **Create Account** / **Manage** / disable icon. See the admin guide, section 6.

**First admin, or locked out of all admins** (from an instance or CloudShell, section 3, with DB env vars set):
```sh
node scripts/create-admin.js person@example.org "First [Middle] Last"
```
It prints a **temporary password** and refuses if the email already exists.

**Emergency disable via SQL:**
```sql
UPDATE srca.users SET status = 'disabled' WHERE lower(email) = lower('person@example.org');
DELETE FROM srca.session WHERE (sess->>'userId')::bigint =
  (SELECT user_id FROM srca.users WHERE lower(email) = lower('person@example.org'));
```
Disabled users are also cut off from the Field App sync on their next request.

**Resend an invite:** the server has `POST /admin/users/:id/resend`, and an error message refers to a "Resend invite" button. No such button appears in `views/admin/users.ejs` today (confirm). The workaround is to have the user use **Forgot your password?**.

**MFA on/off:** set globally by `MFA_EMAIL` (below). A per-user toggle is in progress.

---

## 7. Environment variables

Set in EB → `src-web-env` → **Configuration** → **Updates, monitoring, and logging** → **Environment properties**. Secrets use **Source: Secrets Manager**. Names only. **Never commit values.**

| Name | Purpose | Secret? |
| --- | --- | :-: |
| `NODE_ENV` | `production` on EB. Enables secure cookies and requires a DB. | |
| `PORT` | Listen port (EB sets this) | |
| `SITE_URL` | Canonical address (`https://solomonrisecare.org`), used in email links and redirects | |
| `TRUST_PROXY_HOPS` | Proxy hops to trust for client IP (default 3: CloudFront + LB) | |
| `SESSION_SECRET` | Signs session cookies | Yes |
| `DATABASE_URL` | Full connection string (alternative to `DB_*`) | Yes |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` | Database connection (preferred on AWS) | |
| `DB_PASSWORD` | Database password | Yes |
| `RDS_HOSTNAME`, `RDS_PORT`, `RDS_DB_NAME`, `RDS_USERNAME`, `RDS_PASSWORD` | Fallbacks if an EB-attached RDS sets these | (Yes) |
| `DATABASE_SSL` | `true` for RDS (TLS) | |
| `DATABASE_SSL_CA` | Optional path to the RDS CA bundle to verify the cert | |
| `DB_SSL` | `scripts/run-sql.js` only. `off` disables TLS for a local DB. | |
| `SES_REGION` | Region of the verified SES identity. Enables SES sending. | |
| `MAIL_FROM` | From address (must be on the SES identity) | |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Alternative SMTP mail transport | `SMTP_PASS` |
| `MFA_EMAIL` | Emailed sign-in codes: `off` (default) / `staff` / `all` | |
| `STAFF_ALERT_EMAIL` | Where new-inquiry alerts go when an inquiry has no owner | |
| `SRCA_CONTACT_NAME`, `SRCA_CONTACT_ROLE`, `SRCA_CONTACT_EMAIL`, `SRCA_RESPONSE_TIME` | Public contact card. The email is also the Reply-To on inquiry emails. | |
| `INQUIRY_HOURLY_LIMIT` | Max inquiries per visitor IP per hour (default 5) | |
| `FIELD_APP_URL` | Override for the **Install the Field App** link (default `/field`) | |
| `OPENAI_API_KEY` | Staff AI summary, search and reply drafts | Yes |
| `OPENAI_MODEL` | Model (default `gpt-4.1-mini`) | |
| `STRIPE_SECRET_KEY` | Stripe Checkout for `/donate` | Yes |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /stripe/webhook` | Yes |
| `ADMIN_TEST_DATABASE_URL` | Tests only (`npm run test:admin`). Never set in production. | |
| `CHROME` | Brand build tool only (`brand/tools`). Not used by the app. | |

---

## 8. Email (Amazon SES)

- The app sends through the SES API (`@aws-sdk/client-sesv2`), signed by the **EB instance role**. The role needs `ses:SendEmail`. There is no email password.
- SES console (region = `SES_REGION`, (confirm) which region) → **Identities**: the `solomonrisecare.org` domain should be **Verified** with **DKIM: Successful**.
- **Account dashboard**: confirm the account has **production access** (out of the sandbox). Otherwise replies to unverified addresses fail.
- DNS records (DNS is hosted at Cloudflare):

| Record | Status |
| --- | --- |
| DKIM (3 CNAMEs from SES Easy DKIM) | Set (confirm "Successful" in SES) |
| SPF (TXT `v=spf1 include:amazonses.com ~all`, or custom MAIL FROM domain) | (confirm exact record) |
| DMARC (`_dmarc` TXT) | **`p=none`** (monitoring only) |

**DMARC next step:** review aggregate reports (`rua=`) for 2–4 weeks. Once SES mail passes SPF/DKIM alignment, move to `p=quarantine`, then `p=reject`.

**If staff aren't getting sign-in codes:**
1. Look for `Could not send sign-in code` in the logs and the `mfa_code_sent` events in `/admin/activity`.
2. Check SES → **Account dashboard** for sending pauses, bounce or complaint rates, and suppression list entries for that address.
3. **Emergency:** set `MFA_EMAIL=off` → **Apply** (restarts the app). Staff can sign in with a password only. Turn it back on (`staff`) once email works. Codes are email-only, never SMS.

With no SES/SMTP configured, production logs only the subject and a masked recipient. Invites then show the temporary password on screen.

---

## 9. If OpenAI is down

Affects only **Summary**, **Sort Records** search and **Generate AI Draft** (admin area). Everything else (lists, filters, manual replies, field app, public site) keeps working. Staff get an on-screen message.

1. Check https://status.openai.com.
2. Find `[admin-ai] OpenAI request failed` in the logs and read the `reason`:

| Reason | Action |
| --- | --- |
| `missing_key`, `invalid_key_format` | Check the EB property binding and the plaintext value in Secrets Manager |
| `authentication` | Key revoked or wrong. Rotate it (section 5). |
| `model_access`, `permission` | `OPENAI_MODEL` not available to the project or key |
| `quota`, `rate_limit` | Billing or limits on the OpenAI project |
| `network_error`, `timeout`, `upstream_error` | Provider outage or outbound network. Wait it out. |

3. Tell staff to write replies manually in the meantime. No data is lost.

App limits: 12 AI requests per user per 5 minutes per instance, 25 s timeout, `store: false`.

---

## 10. Stripe (online giving)

- `/donate` saves a `Pending` row in `srca.donation_pledges`, then redirects to Stripe Checkout. Monthly gifts become Stripe subscriptions.
- The webhook **`POST https://solomonrisecare.org/stripe/webhook`** handles `checkout.session.completed`, `checkout.session.async_payment_succeeded` (→ `Received` + thank-you email) and `checkout.session.expired`, `checkout.session.async_payment_failed` (→ `Cancelled`).
- Stripe Dashboard → **Developers → Webhooks**: the endpoint should subscribe to those four events. Its signing secret = `STRIPE_WEBHOOK_SECRET`.
- Keys are **test mode (`sk_test_`) until SR&C owns the account**. Confirm the current mode and who owns the Stripe account (confirm).
- Stripe down or keys missing: the form still saves the pledge. Staff see it in **Admin → Donations** and can send a payment link manually. Failed webhooks are retried by Stripe. Check Webhooks → endpoint → **Event deliveries**.

---

## 11. Other quick fixes

| Symptom | Fix |
| --- | --- |
| Field phones show the old app after a deploy | Bump `CACHE` in `public/field/sw.js` and redeploy |
| Field photo shows "lost in a server update" | Uploaded before photos moved into the database (Dec 3, 2026); ask field staff to re-take it if needed |
| "Too many attempts" for a user | Auto-clears after 15 min, or `UPDATE srca.users SET failed_attempts=0, locked_until=NULL WHERE lower(email)=lower('...');` |
| Inquiry form returns 429 for a legit org on shared IP | Raise `INQUIRY_HOURLY_LIMIT` |
| 5xx after deploy | Check **Events** and `web.stdout.log`. Roll back (section 2). Check for a missing schema change (section 3). |

---

## 12. Monthly costs (fill in)

| Service | What it's for | Monthly cost (USD) | Notes / owner |
| --- | --- | --- | --- |
| Elastic Beanstalk (EC2 instances + load balancer) | App servers | | |
| RDS PostgreSQL (+ backup storage) | Database | | |
| CloudFront | CDN / HTTPS | | |
| Secrets Manager | ~$0.40 per secret | | |
| SES | Email | | |
| CloudWatch Logs | Log streaming | | |
| Cloudflare DNS / domain registration | DNS, `solomonrisecare.org` | | |
| OpenAI API | Staff AI features | | |
| Stripe | Per-transaction fees (not monthly) | | |
| **Total** | | | |
