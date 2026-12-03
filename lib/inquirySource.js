// Lets the admin pick an email from recent inquiry-form submissions when creating an account.
// Forgiving on purpose: if the query fails it returns an empty list and the admin types the email.
// Returns the 25 most recent inquiries' names, phone and email (those without an email are skipped).
async function recentInquiryContacts(pool) {
  try {
    const { rows } = await pool.query(
      `SELECT first_name, middle_name, last_name, concat_ws(' ', i.first_name, i.middle_name, i.last_name) AS name, phone, email, inquiry_type AS type
         FROM srca.inquiries i ORDER BY received_at DESC LIMIT 25`,
    );
    return rows.filter((r) => r.email);
  } catch {
    return [];
  }
}

module.exports = { recentInquiryContacts };
