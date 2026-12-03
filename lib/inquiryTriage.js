// AI inquiry triage (brief: classify type, pillar, likely value, flag spam, suggest an owner).
// The AI's suggestion (ai_*) and the values staff confirm (staff_*) are stored side by side in
// srca.inquiry_triage. Every value staff change is logged in srca.inquiry_triage_overrides, and
// accuracy() compares the two to measure how often staff accept what the AI suggested.
// Triage never blocks the public form: it runs after the inquiry is saved and swallows errors.
const { fullNameSql } = require('./names');

// The five things the AI suggests for each inquiry, and their labels on the page.
const FIELDS = ['type', 'pillars', 'value', 'spam', 'owner'];
const FIELD_LABELS = { type: 'Type', pillars: 'Pillars', value: 'Likely value', spam: 'Spam', owner: 'Owner' };

// What the AI sees: the inquiry's own answers and message, never the person's name, email or phone.
async function triageInput(pool, inquiryId) {
  const { rows } = await pool.query(`SELECT i.inquiry_type, i.organization, i.role, i.country, i.giving_range,
      i.university_program, i.message,
      ARRAY(SELECT p.pillar_key FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
        WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.pillar_id) AS pillars,
      ARRAY(SELECT s.support_key FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
        WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.support_type_id) AS support
    FROM srca.inquiries i WHERE i.inquiry_id = $1`, [inquiryId]);
  return rows[0] || null;
}

// Possible owners (same people as the Owner list): first name, role, workload and usual inquiry types.
async function triageStaff(pool) {
  const { rows } = await pool.query(`SELECT u.user_id, u.first_name, r.role_key,
      (SELECT count(*)::int FROM srca.inquiries o WHERE o.owner_id = u.user_id AND o.status <> 'Closed') AS open_inquiries,
      ARRAY(SELECT o.inquiry_type FROM srca.inquiries o WHERE o.owner_id = u.user_id
        GROUP BY o.inquiry_type ORDER BY count(*) DESC, o.inquiry_type LIMIT 3) AS usual_types
    FROM srca.users u JOIN srca.roles r USING (role_id)
    WHERE r.role_key IN ('admin', 'editor', 'viewer') AND u.status = 'active'
    ORDER BY u.user_id LIMIT 30`);
  return rows;
}

// Ask the AI and store its suggestion. A new suggestion needs a fresh review, so staff_* are cleared.
// If the AI is unavailable, an 'unavailable' row is stored (unless a good suggestion already exists)
// and the error is returned instead of thrown.
//
// `triager` is the function that actually calls the AI (from lib/adminAi.js). It's passed in so
// tests can swap in a fake one.
async function runTriage(pool, inquiryId, triager) {
  const inquiry = await triageInput(pool, inquiryId);
  if (!inquiry) return { error: 'This inquiry could not be found.' };
  let result;
  try {
    result = await triager(inquiry, await triageStaff(pool));
  } catch (error) {
    // Errors with a status are expected ones with a message meant for staff (e.g. "AI not
    // configured"); anything else is unexpected, so it's logged and a generic message is shown.
    if (!error.status) console.error('[admin-ai] Inquiry triage failed', error.code || error.name);
    const message = error.status ? String(error.message).slice(0, 300) : 'AI triage could not be completed.';
    // Record the failure. ON CONFLICT ... WHERE t.status = 'unavailable' means an existing good
    // suggestion is never overwritten by a failure.
    await pool.query(`INSERT INTO srca.inquiry_triage AS t (inquiry_id, status, ai_error) VALUES ($1, 'unavailable', $2)
      ON CONFLICT (inquiry_id) DO UPDATE SET status = 'unavailable', ai_error = EXCLUDED.ai_error, triaged_at = now()
      WHERE t.status = 'unavailable'`, [inquiryId, message]);
    return { error: message };
  }
  // Save the suggestion: insert a new row, or replace the old suggestion (an "upsert").
  await pool.query(`INSERT INTO srca.inquiry_triage (inquiry_id, status, ai_type, ai_pillars, ai_value, ai_value_reason,
      ai_spam, ai_spam_reason, ai_owner_id, ai_owner_reason, ai_model)
    VALUES ($1, 'done', $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (inquiry_id) DO UPDATE SET status = 'done', ai_type = EXCLUDED.ai_type, ai_pillars = EXCLUDED.ai_pillars,
      ai_value = EXCLUDED.ai_value, ai_value_reason = EXCLUDED.ai_value_reason, ai_spam = EXCLUDED.ai_spam,
      ai_spam_reason = EXCLUDED.ai_spam_reason, ai_owner_id = EXCLUDED.ai_owner_id, ai_owner_reason = EXCLUDED.ai_owner_reason,
      ai_model = EXCLUDED.ai_model, ai_error = NULL, triaged_at = now(),
      staff_type = NULL, staff_pillars = NULL, staff_value = NULL, staff_spam = NULL, staff_owner_id = NULL,
      reviewed_by = NULL, reviewed_at = NULL`,
  [inquiryId, result.type, result.pillars, result.value, result.value_reason || null, result.spam,
    result.spam_reason || null, result.owner_id, result.owner_reason || null, result.model || null]);
  return { triage: result };
}

// After the public form saves an inquiry: run triage without delaying or failing the visitor's request.
// setImmediate runs it just after the current request has been answered.
function triageInBackground(pool, inquiryId, triager) {
  setImmediate(() => {
    runTriage(pool, inquiryId, triager).catch((error) => console.error('[admin-ai] Could not store inquiry triage', error.code || error.name));
  });
}

// One inquiry's triage row, with names for the AI's suggested owner, the staff-chosen owner and
// the reviewer (the users table is joined three times under different aliases). Null if none yet.
async function load(pool, inquiryId) {
  const { rows } = await pool.query(`SELECT t.*, NULLIF(${fullNameSql('ao')}, '') AS ai_owner, NULLIF(${fullNameSql('so')}, '') AS staff_owner,
      NULLIF(${fullNameSql('rb')}, '') AS reviewer
    FROM srca.inquiry_triage t
    LEFT JOIN srca.users ao ON ao.user_id = t.ai_owner_id
    LEFT JOIN srca.users so ON so.user_id = t.staff_owner_id
    LEFT JOIN srca.users rb ON rb.user_id = t.reviewed_by
    WHERE t.inquiry_id = $1`, [inquiryId]);
  return rows[0] || null;
}

// Values as comparable strings, so a suggestion and a staff value can be compared and logged.
// Pillars as one sorted string, so the same pillars in a different order still compare equal.
const sortedPillars = (pillars) => [...(pillars || [])].sort().join(',');
// One field's value as a string ('' when empty), from either the AI's values or the staff's.
function fieldValue(field, values) {
  if (field === 'pillars') return sortedPillars(values.pillars);
  if (field === 'spam') return values.spam === null || values.spam === undefined ? '' : String(values.spam);
  if (field === 'owner') return values.owner_id ? String(values.owner_id) : '';
  return values[field] || '';
}
// The AI's suggestion from a triage row, in the same shape as a staff review.
const aiValues = (row) => ({ type: row.ai_type, pillars: row.ai_pillars, value: row.ai_value, spam: row.ai_spam, owner_id: row.ai_owner_id });

// Read the staff review form. Returns { values } or { error }.
// The second argument holds the allowed choices; anything not on those lists is refused.
function readReview(body, { types, pillars, values, owners }) {
  // A form sends one checkbox as a string and several as an array; this always gives an array.
  const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(String);
  const chosen = list(body.pillars);
  const review = {
    type: String(body.type || ''), pillars: pillars.filter((pillar) => chosen.includes(pillar)),
    value: String(body.value || ''), spam: body.spam === 'yes' ? true : body.spam === 'no' ? false : null,
    owner_id: String(body.owner_id || '') || null,
  };
  if (!types.includes(review.type) || !values.includes(review.value) || review.spam === null ||
      chosen.some((pillar) => !pillars.includes(pillar)) || (review.owner_id && !owners.includes(review.owner_id))) {
    return { error: 'Choose a valid type, likely value, spam answer and owner.' };
  }
  return { values: review };
}

// Save what staff confirmed, log each value that differs from the AI's suggestion, and return the
// overridden fields. Runs in the caller's transaction.
// Returns null when there's no finished AI suggestion to review.
async function saveReview(client, inquiryId, userId, review) {
  // FOR UPDATE locks the row so two staff saving at once can't interleave.
  const { rows } = await client.query(`SELECT * FROM srca.inquiry_triage WHERE inquiry_id = $1 AND status = 'done' FOR UPDATE`, [inquiryId]);
  if (!rows[0]) return null;
  const ai = aiValues(rows[0]);
  // The fields where staff chose something different from the AI.
  const overrides = FIELDS.filter((field) => fieldValue(field, ai) !== fieldValue(field, review));
  await client.query(`UPDATE srca.inquiry_triage SET staff_type = $2, staff_pillars = $3, staff_value = $4, staff_spam = $5,
      staff_owner_id = $6, reviewed_by = $7, reviewed_at = now() WHERE inquiry_id = $1`,
  [inquiryId, review.type, review.pillars, review.value, review.spam, review.owner_id, userId]);
  for (const field of overrides) {
    await client.query(`INSERT INTO srca.inquiry_triage_overrides (inquiry_id, field, ai_value, staff_value, overridden_by)
      VALUES ($1, $2, $3, $4, $5)`, [inquiryId, field, fieldValue(field, ai), fieldValue(field, review), userId]);
  }
  return { overrides, ai };
}

// How often staff kept the AI's suggestion, over every reviewed triage (each inquiry's latest review).
// The inner query marks, for each reviewed inquiry, whether each field matched (true/false); the
// outer query counts the matches. "accepted" = all five matched. Pillars are compared after sorting,
// and IS NOT DISTINCT FROM treats "both empty" (NULL) owners as a match.
async function accuracy(pool) {
  const { rows } = await pool.query(`SELECT count(*)::int AS reviewed,
      count(*) FILTER (WHERE same_type AND same_pillars AND same_value AND same_spam AND same_owner)::int AS accepted,
      count(*) FILTER (WHERE same_type)::int AS type, count(*) FILTER (WHERE same_pillars)::int AS pillars,
      count(*) FILTER (WHERE same_value)::int AS value, count(*) FILTER (WHERE same_spam)::int AS spam,
      count(*) FILTER (WHERE same_owner)::int AS owner
    FROM (SELECT ai_type = staff_type AS same_type,
        ARRAY(SELECT unnest(ai_pillars) ORDER BY 1) = ARRAY(SELECT unnest(COALESCE(staff_pillars, '{}')) ORDER BY 1) AS same_pillars,
        ai_value = staff_value AS same_value, ai_spam = staff_spam AS same_spam,
        ai_owner_id IS NOT DISTINCT FROM staff_owner_id AS same_owner
      FROM srca.inquiry_triage WHERE status = 'done' AND reviewed_at IS NOT NULL) t`);
  return rows[0];
}

module.exports = { FIELDS, FIELD_LABELS, triageInput, triageStaff, runTriage, triageInBackground, load, readReview, saveReview, accuracy, fieldValue };
