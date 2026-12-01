# Solomon Rise & Care Association

Three public prototype pages built with Node.js, Express, EJS, and PostgreSQL.

## Run locally

```sh
npm ci
npm start
```

Open `http://localhost:3000`. With no database configured, development runs in demo mode and discards form submissions. Use sample details when testing. The port defaults to 3000 and can be set with `PORT`.

## Connect PostgreSQL

Run the schema script against a development database before starting the app. The prototype uses its own `srca_public` schema.

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/public-site.sql
npm start
```

Set and export `DATABASE_URL` for both commands. The database user needs access to the schema, permission to insert inquiry rows and their choices, and permission to read published results. Use database TLS for a remote deployment. With `NODE_ENV=production`, inquiries require a working database.

| Setting | Purpose |
| --- | --- |
| `SRCA_CONTACT_NAME` | Approved public contact name, also assigned to new inquiries |
| `SRCA_CONTACT_ROLE` | Public contact role |
| `SRCA_CONTACT_EMAIL` | Approved public email address |
| `SRCA_RESPONSE_TIME` | Approved follow-up wording |

## Prototype behavior

- Home explains the three pillars and offers direct inquiry paths for donors, funders, and partners.
- About includes the association’s history and an accountability section. Add approved board, registration, partner, and reporting details there when available.
- Inquiry uses a single form with type-specific fields. PostgreSQL saves the inquiry as `New` and stores its pillar and support choices in the same transaction. The screen confirms successful receipt. Set the contact name to record an owner with each new inquiry. Email acknowledgments, staff notifications, and overdue follow-up tracking require the team's staff workflow.
- Home sums approved, incremental field results by metric and displays each latest recording date. The database starts empty. Connect `db/store.js` to the team's approved field-entry source when that pipeline is available.

The coast image is an AI-generated landscape for the design prototype. Replace it with an approved photo from the client before publishing. The palm logo is editable at `public/images/palm.svg`.

## Design references

The Monday MoSCoW table prioritizes the public site, Home, accountability, contact, and an inquiry form. The Five Whys points to unclear responsibility and response standards for supporter inquiries. The contact card, database owner field, and receipt make those parts of the journey visible. Ask about a pillar on the inquiry form to start a discussion about how support could be used.

AI assisted with the prototype design, implementation, verification, and illustrative photography. The team provided the client brief, Monday analysis, wireframes, and design choices.
