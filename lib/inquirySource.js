// Lets the admin pick an email from recent inquiry-form submissions when creating an account.
// Forgiving on purpose: if the query fails it returns an empty list and the admin types the email.
async function recentInquiryContacts(pool) {
  try {
    const { rows } = await pool.query(
      `SELECT contact_name AS name, email, inquiry_type AS type
         FROM srca.inquiries ORDER BY received_at DESC LIMIT 25`,
    );
    return rows.filter((r) => r.email);
  } catch {
    return [];
  }
}

module.exports = { recentInquiryContacts };
