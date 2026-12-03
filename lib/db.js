// Database connection helpers.
//
// Decision: the connection can come from DATABASE_URL (simple local setup) or from
// separate DB_* variables. The separate form is what you want on Elastic Beanstalk,
// because the class requires DB credentials to be Beanstalk environment properties
// whose values come from AWS Secrets Manager, and a password with special characters
// is safer as its own variable than inside a URL.
const { Pool } = require('pg');

// Works out how to connect from the environment variables. Returns null when none are set,
// which the app treats as "no database" (demo mode on a laptop).
function connectionConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL };
  const host = process.env.DB_HOST || process.env.RDS_HOSTNAME;
  if (!host) return null;
  return {
    host,
    port: Number(process.env.DB_PORT || process.env.RDS_PORT || 5432),
    database: process.env.DB_NAME || process.env.RDS_DB_NAME,
    user: process.env.DB_USER || process.env.RDS_USERNAME,
    password: process.env.DB_PASSWORD || process.env.RDS_PASSWORD,
  };
}

// Encryption (TLS) settings for the connection. Off unless DATABASE_SSL=true.
function sslConfig() {
  if (process.env.DATABASE_SSL !== 'true') return undefined;
  // RDS PostgreSQL 15+ requires TLS. To also verify the server certificate, download the
  // AWS RDS CA bundle, commit it as certs/global-bundle.pem and set DATABASE_SSL_CA.
  const caPath = process.env.DATABASE_SSL_CA;
  if (caPath) return { ca: require('node:fs').readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
  return { rejectUnauthorized: false }; // encrypted, but the certificate is not verified
}

// Creates the shared connection pool (up to 10 connections reused across requests), or null when
// there is no database configured. Gives up connecting after 3 seconds instead of hanging.
function createPool() {
  const config = connectionConfig();
  if (!config) return null;
  const pool = new Pool({ ...config, ssl: sslConfig(), connectionTimeoutMillis: 3000, max: 10 });
  // Log (rather than crash on) a connection that drops while sitting idle in the pool.
  pool.on('error', (error) => console.error('Idle database connection failed', error.code || error.name));
  return pool;
}

// Run `work(client)` inside one transaction: everything commits together or not at all.
// If `work` throws, the changes are rolled back and the error is passed on. The connection is
// always given back to the pool at the end (the `finally` block).
async function withTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createPool, withTransaction };
