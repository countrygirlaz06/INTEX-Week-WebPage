// Database writes and reads for the public site: saving inquiries and donation pledges, Stripe
// payment status, and the impact numbers shown on the home page.
const { nameMatchesSql } = require('../lib/names');

// Saves a submitted inquiry, its pillar and support choices, and its booked call (if any), all
// in one transaction. Returns the new inquiry id, or null if this exact form was already saved
// (same submissionKey: a double-click or a retry). `assignedContact` is the site's named contact,
// used to pick an owner.
async function saveInquiry(pool, inquiry, assignedContact, submissionKey, callAt = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO srca.inquiries (
        inquiry_type, source_page, first_name, middle_name, last_name, email, phone, organization, role,
        country, state_province, university_program, giving_range, message, newsletter_opt_in,
        consent_to_contact, owner_id, submission_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        -- owner: a repeat submitter (same email) stays with whoever owns their latest inquiry, so
        -- one person talks to one contact; otherwise the site's named contact, if they have a
        -- staff account with that name
        COALESCE(
          (SELECT p.owner_id FROM srca.inquiries p JOIN srca.users o ON o.user_id = p.owner_id
            WHERE lower(p.email) = lower($6::varchar) AND o.status = 'active'
            ORDER BY p.received_at DESC, p.inquiry_id DESC LIMIT 1),
          (SELECT u.user_id FROM srca.users u WHERE ${nameMatchesSql('u', '$17')} AND u.status <> 'disabled'
            ORDER BY u.user_id LIMIT 1)),
        $18)
      ON CONFLICT (submission_key) DO NOTHING
      RETURNING inquiry_id`,
      [
        inquiry.type, inquiry.source, inquiry.firstName, inquiry.middleName || null, inquiry.lastName,
        inquiry.email, inquiry.phone || null, inquiry.organization || null, inquiry.role || null,
        inquiry.country === 'Other' ? inquiry.otherCountry : inquiry.country,
        inquiry.state || null,
        inquiry.program || null, inquiry.giving || null, inquiry.message,
        inquiry.newsletter, inquiry.consent, assignedContact || null, submissionKey,
      ],
    );

    // A retry of the same form leaves the already committed inquiry intact.
    if (!result.rowCount) {
      await client.query('COMMIT');
      return null;
    }

    // the form sends keys ('education', 'funding'); the link tables hold the lookup ids
    const id = result.rows[0].inquiry_id;
    await client.query(
      `INSERT INTO srca.inquiry_pillars (inquiry_id, pillar_id)
       SELECT $1, pillar_id FROM srca.pillars WHERE pillar_key = ANY($2::text[])`,
      [id, inquiry.pillars],
    );
    await client.query(
      `INSERT INTO srca.inquiry_support_types (inquiry_id, support_type_id)
       SELECT $1, support_type_id FROM srca.support_types WHERE support_key = ANY($2::text[])`,
      [id, inquiry.support],
    );

    // A call time picked on the form. If someone else booked it a moment ago, the unique
    // index refuses it and the whole inquiry rolls back so the visitor can choose again.
    if (callAt) {
      await client.query('INSERT INTO srca.appointments (inquiry_id, starts_at) VALUES ($1, $2)', [id, callAt]);
    }

    await client.query('COMMIT');
    return id;
  } catch (error) {
    // Anything failed: undo everything, so there's never half an inquiry saved.
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release(); // give the connection back to the pool
  }
}

// Home page "Measurable Impact" numbers, calculated from APPROVED field entries (brief:
// "results from data", each with an as-of date). Keys match lib/results.js:
//   education  people served in approved Education entries
//   employees  each business's most recent approved headcount, added up
// Anything not calculated here keeps the figure built into lib/results.js.
// "latest_staff" uses DISTINCT ON to keep one row per business: its newest approved report.
async function getPublishedResults(pool) {
  const { rows } = await pool.query(
    `WITH approved AS (
       SELECT e.*, pl.pillar_key, p.kind
         FROM srca.field_entries e
         JOIN srca.projects p USING (project_id)
         JOIN srca.pillars pl USING (pillar_id)
        WHERE p.published AND e.status = 'Approved' AND e.story_withdrawn_at IS NULL
     ),
     latest_staff AS (
       SELECT DISTINCT ON (project_id) employees, entry_date
         FROM approved
        WHERE kind = 'business' AND employees IS NOT NULL
        ORDER BY project_id, entry_date DESC, entry_id DESC
     )
     SELECT 'education' AS metric, SUM(people_served)::text AS total, MAX(entry_date)::text AS "asOf"
       FROM approved WHERE pillar_key = 'education' AND people_served IS NOT NULL
     UNION ALL
     SELECT 'employees', SUM(employees)::text, MAX(entry_date)::text FROM latest_staff`,
  );
  return Object.fromEntries(rows.filter((row) => row.total !== null).map((row) => [row.metric, row]));
}

// Quick donation form. Retrying the same form (same submission_key) doesn't add a second row.
// designation 'needed-most' has no pillar, so pillar_id stays NULL.
async function savePledge(pool, pledge, submissionKey) {
  const { rows } = await pool.query(
    `INSERT INTO srca.donation_pledges (
       submission_key, first_name, middle_name, last_name, email, phone, country, state_province,
       amount_cents, frequency, pillar_id, note, newsletter_opt_in, consent_to_contact
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       (SELECT pillar_id FROM srca.pillars WHERE pillar_key = $11), $12, $13, $14)
     ON CONFLICT (submission_key) DO NOTHING
     RETURNING pledge_id`,
    [
      submissionKey, pledge.firstName, pledge.middleName || null, pledge.lastName, pledge.email,
      pledge.phone || null,
      (pledge.country === 'Other' ? pledge.otherCountry : pledge.country) || null,
      pledge.state || null, pledge.amountCents, pledge.frequency, pledge.designation,
      pledge.note || null, pledge.newsletter, pledge.consent,
    ],
  );
  return rows[0]?.pledge_id ?? null;
}

// Stripe Checkout session id for a pledge (shown to staff as "Payment ref").
async function setPledgePaymentReference(pool, submissionKey, reference) {
  await pool.query('UPDATE srca.donation_pledges SET payment_reference = $2 WHERE submission_key = $1', [submissionKey, reference]);
}

// Called by the Stripe webhook and the thank-you page; safe to run twice (only Pending rows change).
// Returns the donor details when this call made the change, otherwise null, so whichever caller
// gets there first sends the thank-you email and the other one doesn't.
async function setPledgeStatusByReference(pool, reference, status) {
  const { rows } = await pool.query(
    `UPDATE srca.donation_pledges d SET status = $2, updated_at = now()
      WHERE payment_reference = $1 AND status = 'Pending'
      RETURNING d.first_name, d.email, d.amount_cents, d.frequency,
        (SELECT label FROM srca.pillars p WHERE p.pillar_id = d.pillar_id) AS pillar_label`, [reference, status]);
  return rows[0] || null;
}

// "From the field" on the home page: what approved field reports show for the last `days` days.
// Counted as activity in a window (visits, people served at those visits, projects with work underway), so
// nothing needs de-duplicating: someone served at two visits counts twice because two visits happened.
async function getFieldActivity(pool, days = 30) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS visits, COALESCE(SUM(e.people_served), 0)::int AS people,
            count(DISTINCT e.project_id)::int AS projects, MAX(e.entry_date)::text AS "asOf"
       FROM srca.field_entries e JOIN srca.projects p USING (project_id)
      WHERE p.published AND e.status = 'Approved' AND e.entry_date >= current_date - $1::int`, [days]);
  return { days, ...rows[0] };
}

module.exports = { saveInquiry, savePledge, getPublishedResults, getFieldActivity, setPledgePaymentReference, setPledgeStatusByReference };
