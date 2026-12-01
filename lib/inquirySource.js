// Lets the admin pick an email from recent inquiry-form submissions when creating an account.
// The inquiry table's column names are not known to this package, so this is deliberately
// forgiving: if the query fails it returns an empty list and the admin simply types the email.
// To enable it, change the SQL below to match your inquiry table (see INSTRUCTIONS.md).
async function recentInquiryContacts(pool) {
  try {
    const { rows } = await pool.query(
      `SELECT contact_name AS name, contact_email AS email, organization_type AS type
         FROM inquiries ORDER BY created_at DESC LIMIT 25`,
    );
    return rows.filter((r) => r.email);
  } catch {
    return [];
  }
}

module.exports = { recentInquiryContacts };
