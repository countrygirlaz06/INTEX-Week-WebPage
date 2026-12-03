// Runs SQL files against the SR&C database without psql (e.g. from AWS CloudShell inside the VPC).
// DB_SSL=off for a local database without TLS.
// Usage:
//   export DB_HOST=... DB_NAME=... DB_USER=...   (the password is asked for, not typed on the command line)
//   node scripts/run-sql.js db/schema.sql db/update-projects-2026-12.sql
//   node scripts/run-sql.js --check
// Each file runs in one transaction: if anything fails, that file changes nothing.
const fs = require('fs');
const readline = require('readline');
const { Client } = require('pg');

// The database password: from DB_PASSWORD if set, otherwise asked for in the terminal with the
// typing hidden (so it never appears on screen or in the shell history).
function askPassword() {
  if (process.env.DB_PASSWORD) return Promise.resolve(process.env.DB_PASSWORD);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = true;
    rl._writeToOutput = (s) => { if (!rl.stdoutMuted || s.includes('Database password')) rl.output.write(s); };
    rl.question('Database password: ', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const files = process.argv.slice(2).filter((a) => a !== '--check');
  for (const k of ['DB_HOST', 'DB_NAME', 'DB_USER']) if (!process.env[k]) { console.error(`Set ${k} first (see the top of this file).`); process.exit(1); }
  const client = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 5432), database: process.env.DB_NAME,
    user: process.env.DB_USER, password: await askPassword(), ssl: process.env.DB_SSL === 'off' ? false : { rejectUnauthorized: false }, connectionTimeoutMillis: 10000,
  });
  client.on('notice', () => {}); // "already exists, skipping" notices are normal
  await client.connect();
  console.log('Connected to', process.env.DB_NAME);
  for (const file of files) {
    const sql = fs.readFileSync(file, 'utf8').replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '');
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
      console.log('OK  ', file);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('FAILED', file, '-', error.message, '(nothing in this file was changed)');
      await client.end(); process.exit(1);
    }
  }
  const { rows: [r] } = await client.query(`SELECT (SELECT count(*)::int FROM srca.inquiries) AS inquiries,
    to_regclass('srca.inquiry_notes') IS NOT NULL AS notes, to_regclass('srca.inquiry_contacts') IS NOT NULL AS contacts`);
  console.log(`Check: ${r.inquiries} inquiries; notes table ${r.notes ? 'ready' : 'MISSING'}; contacts table ${r.contacts ? 'ready' : 'MISSING'}`);
  await client.end();
})().catch((error) => { console.error('Could not finish:', error.message); process.exit(1); });
