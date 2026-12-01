// Creates the FIRST admin account (there is no sign-up page, so someone has to start somewhere).
// Usage:  node scripts/create-admin.js you@example.org "Your Name"
// It prints a temporary password. Log in with it, then you will be asked to choose your own.
// Safe to run again: it refuses if the email already exists.
const { createPool } = require('../lib/db');
const passwords = require('../lib/passwords');

(async () => {
  const [email, ...nameParts] = process.argv.slice(2);
  const fullName = nameParts.join(' ').trim();
  if (!email || !fullName) {
    console.error('Usage: node scripts/create-admin.js you@example.org "Your Name"');
    process.exit(1);
  }
  const pool = createPool();
  if (!pool) {
    console.error('No database configured. Set DATABASE_URL (or DB_HOST, DB_NAME, DB_USER, DB_PASSWORD).');
    process.exit(1);
  }
  const temp = passwords.generateTemporaryPassword();
  try {
    await pool.query(
      `INSERT INTO srca_accounts.users (email, full_name, role_id, password_hash)
       VALUES ($1, $2, (SELECT role_id FROM srca_accounts.roles WHERE role_key = 'admin'), $3)`,
      [email.trim(), fullName, await passwords.hash(temp)],
    );
    console.log(`Admin created for ${email}\nTemporary password: ${temp}\nLog in at /login; you will be asked to choose a new password.`);
  } catch (error) {
    console.error(error.code === '23505' ? 'That email already has an account.' : `Failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
