// Audit log: who did what, when, from where. The class brief asks for a record of who changed
// things, so every account change and every log in attempt is written here. A failure to write
// the log is reported but never blocks the person's action.
//
//   pool         the database connection pool
//   req          the request: gives the signed-in user (the "actor") and their IP address
//   action       short name of what happened, e.g. 'login_failed' or 'inquiry_edited'
//   targetUserId the account the action was done to, if any
//   detail       extra facts about the action, saved as JSON
async function audit(pool, req, action, targetUserId = null, detail = {}) {
  try {
    await pool.query(
      `INSERT INTO srca.audit_log (actor_user_id, action, target_user_id, detail, ip)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.user?.user_id || null, action, targetUserId, JSON.stringify(detail), req.ip || null],
    );
  } catch (error) {
    console.error('Could not write audit log', error.code || error.name);
  }
}

module.exports = { audit };
