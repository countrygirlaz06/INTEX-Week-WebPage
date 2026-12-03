// Inquiry CRM extras: staff notes, additional contacts, repeat submitters and the CSV export.
// The list/filter queries live in lib/adminOverview.js; this file adds what hangs off one record.
const { fullNameSql } = require('./names');
const { inquiryWhere, overdueSql } = require('./adminOverview');

// A simple "something@something.something" email check.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Longest staff note allowed, in characters.
const NOTE_MAX = 2000;
// Tidies a typed value: trims it, squeezes runs of spaces/tabs into one space, and cuts it to
// `max` characters. Anything that isn't text becomes ''.
const clean = (value, max) => (typeof value === 'string' ? value.trim().replace(/[ \t]+/g, ' ').slice(0, max) : '');

// ---------------------------------------------------------------- notes
// All staff notes on one inquiry, newest first, with the author's name. LEFT JOIN keeps notes
// whose author account was deleted (author is then null).
async function notes(pool, inquiryId) {
  const { rows } = await pool.query(`SELECT n.note_id, n.body, n.created_at, n.author_id,
      NULLIF(${fullNameSql('u')}, '') AS author
    FROM srca.inquiry_notes n LEFT JOIN srca.users u ON u.user_id = n.author_id
    WHERE n.inquiry_id = $1 ORDER BY n.created_at DESC, n.note_id DESC`, [inquiryId]);
  return rows;
}

// Reads the note from the form. Returns { text } when it's fine, or { error } when it's empty or too long.
function readNote(body) {
  const text = typeof body.note === 'string' ? body.note.trim() : '';
  if (!text) return { error: 'Write a note before saving.' };
  if (text.length > NOTE_MAX) return { error: `Notes can be up to ${NOTE_MAX} characters.` };
  return { text };
}

// Saves a note and returns its new id. "INSERT ... SELECT ... WHERE inquiry_id = $1" only inserts
// if the inquiry exists, so a note can't be added to a missing inquiry; then it returns null.
async function addNote(pool, inquiryId, authorId, text) {
  const { rows } = await pool.query(`INSERT INTO srca.inquiry_notes (inquiry_id, author_id, body)
    SELECT inquiry_id, $2, $3 FROM srca.inquiries WHERE inquiry_id = $1 RETURNING note_id`, [inquiryId, authorId, text]);
  return rows[0]?.note_id ?? null;
}

// Only the author or an admin can remove a note. Returns the deleted row (for the audit log) or null.
async function deleteNote(pool, inquiryId, noteId, user) {
  const { rows } = await pool.query(`DELETE FROM srca.inquiry_notes
    WHERE note_id = $1 AND inquiry_id = $2 AND ($3 OR author_id = $4)
    RETURNING note_id, left(body, 80) AS preview`, [noteId, inquiryId, user.role_key === 'admin', user.user_id]);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------- additional contacts
// Other people staff have added to an inquiry (e.g. a colleague at the same organization), oldest first.
async function contacts(pool, inquiryId) {
  const { rows } = await pool.query(`SELECT contact_id, full_name, role, email, phone, created_at
    FROM srca.inquiry_contacts WHERE inquiry_id = $1 ORDER BY created_at, contact_id`, [inquiryId]);
  return rows;
}

// Reads and checks the "add a contact" form. Returns { values, errors }; errors is empty when it's
// fine. A name is required, plus at least one of email or phone.
function readContact(body) {
  const values = {
    full_name: clean(body.full_name, 120), role: clean(body.role, 120),
    email: clean(body.email, 254).toLowerCase(), phone: clean(body.phone, 40),
  };
  const errors = {};
  if (!values.full_name) errors.full_name = 'Enter their name.';
  if (values.email && !EMAIL_RE.test(values.email)) errors.email = 'Enter a valid email address.';
  if (values.phone && !/^[+\d][\d\s().-]{4,39}$/.test(values.phone)) errors.phone = 'Enter a valid phone number.';
  if (!values.email && !values.phone) errors.email = 'Add an email or a phone number.';
  return { values, errors };
}

// Saves a contact and returns its id (null if the inquiry doesn't exist). NULLIF($3, '') stores
// an empty box as NULL rather than an empty string.
async function addContact(pool, inquiryId, userId, v) {
  const { rows } = await pool.query(`INSERT INTO srca.inquiry_contacts (inquiry_id, full_name, role, email, phone, added_by)
    SELECT inquiry_id, $2, NULLIF($3, ''), NULLIF($4, ''), NULLIF($5, ''), $6 FROM srca.inquiries WHERE inquiry_id = $1
    RETURNING contact_id`, [inquiryId, v.full_name, v.role, v.email, v.phone, userId]);
  return rows[0]?.contact_id ?? null;
}

// Removes a contact. Checking inquiry_id too means a contact can only be removed from its own
// inquiry's page. Returns the removed row (for the audit log) or null.
async function deleteContact(pool, inquiryId, contactId) {
  const { rows } = await pool.query(`DELETE FROM srca.inquiry_contacts WHERE contact_id = $1 AND inquiry_id = $2
    RETURNING contact_id, full_name`, [contactId, inquiryId]);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------- repeat submitters
// Every other inquiry from the same email address (case-insensitive), newest first, so staff
// see one person's whole history from any of their inquiries.
async function related(pool, inquiryId) {
  const { rows } = await pool.query(`SELECT o.inquiry_id, o.inquiry_type, o.status, o.received_at
    FROM srca.inquiries i JOIN srca.inquiries o ON lower(o.email) = lower(i.email) AND o.inquiry_id <> i.inquiry_id
    WHERE i.inquiry_id = $1 ORDER BY o.received_at DESC, o.inquiry_id DESC LIMIT 50`, [inquiryId]);
  return rows;
}

// ---------------------------------------------------------------- CSV export (admins only)
// The spreadsheet's columns, in order: [field name from the query below, column heading].
const EXPORT_COLUMNS = [
  ['inquiry_id', 'Inquiry ID'], ['received', 'Received (Solomon Islands time)'], ['inquiry_type', 'Type'],
  ['status', 'Status'], ['overdue', 'No response after 5 business days'], ['owner', 'Owner'],
  ['first_name', 'First name'], ['middle_name', 'Middle name'], ['last_name', 'Last name'],
  ['email', 'Email'], ['phone', 'Phone'], ['organization', 'Organization'], ['role', 'Role'],
  ['country', 'Country'], ['state_province', 'State / province'], ['pillars', 'Pillars'],
  ['support', 'Type of support'], ['giving_range', 'Giving range'], ['university_program', 'University and program'],
  ['newsletter', 'Newsletter opt-in'], ['consent', 'Consent to be contacted'], ['source_page', 'Source page'],
  ['same_email', 'Inquiries from this email'], ['contacts', 'Additional contacts'], ['notes', 'Staff notes'],
  ['message', 'Message'],
];

// Every inquiry matching the CRM list's current filters, one row each, ready for the CSV.
// Uses the same WHERE clause as the list page, so the export matches what the admin sees.
// The lists (pillars, support types, contacts, notes) are each joined into one text cell with
// ARRAY(SELECT ...) + array_to_string. Times are shown in Solomon Islands time.
async function exportRows(pool, filters, userId) {
  const { where, params } = inquiryWhere(filters, userId);
  const { rows } = await pool.query(`SELECT i.inquiry_id,
      to_char(i.received_at AT TIME ZONE 'Pacific/Guadalcanal', 'YYYY-MM-DD HH24:MI') AS received,
      i.inquiry_type, i.status, CASE WHEN ${overdueSql('i')} THEN 'Yes' ELSE '' END AS overdue,
      NULLIF(${fullNameSql('u')}, '') AS owner,
      i.first_name, i.middle_name, i.last_name, i.email, i.phone, i.organization, i.role,
      i.country, i.state_province,
      array_to_string(ARRAY(SELECT p.label FROM srca.inquiry_pillars ip JOIN srca.pillars p USING (pillar_id)
        WHERE ip.inquiry_id = i.inquiry_id ORDER BY p.pillar_id), '; ') AS pillars,
      array_to_string(ARRAY(SELECT s.label FROM srca.inquiry_support_types ist JOIN srca.support_types s USING (support_type_id)
        WHERE ist.inquiry_id = i.inquiry_id ORDER BY s.support_type_id), '; ') AS support,
      i.giving_range, i.university_program,
      CASE WHEN i.newsletter_opt_in THEN 'Yes' ELSE 'No' END AS newsletter,
      CASE WHEN i.consent_to_contact THEN 'Yes' ELSE 'No' END AS consent,
      i.source_page,
      (SELECT count(*)::int FROM srca.inquiries o WHERE lower(o.email) = lower(i.email)) AS same_email,
      array_to_string(ARRAY(SELECT concat_ws(', ', c.full_name, c.role, c.email, c.phone)
        FROM srca.inquiry_contacts c WHERE c.inquiry_id = i.inquiry_id ORDER BY c.created_at, c.contact_id), ' | ') AS contacts,
      array_to_string(ARRAY(SELECT to_char(n.created_at AT TIME ZONE 'Pacific/Guadalcanal', 'YYYY-MM-DD') || ' '
          || coalesce(NULLIF(${fullNameSql('a')}, ''), 'Former staff') || ': ' || n.body
        FROM srca.inquiry_notes n LEFT JOIN srca.users a ON a.user_id = n.author_id
        WHERE n.inquiry_id = i.inquiry_id ORDER BY n.created_at, n.note_id), ' | ') AS notes,
      i.message
    FROM srca.inquiries i LEFT JOIN srca.users u ON u.user_id = i.owner_id
    ${where} ORDER BY i.received_at DESC, i.inquiry_id DESC`, params);
  return rows;
}

// One CSV cell. Quotes every value, doubles inner quotes, and puts an apostrophe in front of
// anything a spreadsheet would treat as a formula (=, +, -, @, tab, return) so a submitted
// "=HYPERLINK(...)" can't run when staff open the file in Excel ("CSV injection").
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// Builds the whole CSV file as text: a heading row, then one line per inquiry. Inquiry types are
// shown by their label (e.g. "University") rather than their key, when a label is given.
function toCsv(rows, typeLabels = {}) {
  const lines = [EXPORT_COLUMNS.map(([, label]) => csvCell(label)).join(',')];
  for (const row of rows) {
    lines.push(EXPORT_COLUMNS.map(([key]) => csvCell(key === 'inquiry_type' ? typeLabels[row[key]] || row[key] : row[key])).join(','));
  }
  // BOM so Excel opens accents and macrons (e.g. Māori names) correctly; CRLF per RFC 4180.
  return `﻿${lines.join('\r\n')}\r\n`;
}

module.exports = {
  notes, readNote, addNote, deleteNote, contacts, readContact, addContact, deleteContact,
  related, exportRows, toCsv, csvCell, EXPORT_COLUMNS, NOTE_MAX,
};
