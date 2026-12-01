async function saveInquiry(pool, inquiry, assignedContact, submissionKey) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO srca_public.inquiries (
        inquiry_type, source_page, contact_name, email, phone, organization, role,
        country, region, university_program, giving_range, message, newsletter_opt_in,
        consent_to_contact, assigned_contact, submission_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      ON CONFLICT (submission_key) DO NOTHING
      RETURNING id`,
      [
        inquiry.type, inquiry.source, inquiry.name, inquiry.email, inquiry.phone || null,
        inquiry.organization || null, inquiry.role || null,
        inquiry.country === 'Other' ? inquiry.location : inquiry.country,
        inquiry.country === 'Other' ? null : inquiry.location || null,
        inquiry.program || null, inquiry.giving || null, inquiry.message,
        inquiry.newsletter, inquiry.consent, assignedContact || null, submissionKey,
      ],
    );

    // A retry of the same form leaves the already committed inquiry intact.
    if (!result.rowCount) {
      await client.query('COMMIT');
      return;
    }

    const { id } = result.rows[0];
    await client.query(
      'INSERT INTO srca_public.inquiry_pillars (inquiry_id, pillar) SELECT $1, UNNEST($2::text[])',
      [id, inquiry.pillars],
    );
    await client.query(
      'INSERT INTO srca_public.inquiry_support (inquiry_id, support_type) SELECT $1, UNNEST($2::text[])',
      [id, inquiry.support],
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getPublishedResults(pool) {
  const { rows } = await pool.query(
    `SELECT metric, SUM(amount)::text AS total, MAX(recorded_on)::text AS "asOf"
       FROM srca_public.field_results
      WHERE approved_for_publication AND recorded_on <= CURRENT_DATE
      GROUP BY metric`,
  );
  return Object.fromEntries(rows.map((row) => [row.metric, row]));
}

module.exports = { saveInquiry, getPublishedResults };
