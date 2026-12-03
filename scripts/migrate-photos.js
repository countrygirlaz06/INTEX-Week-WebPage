const { createPool } = require('../lib/db');
const { digest, photoKey, readObject, writeObject } = require('../lib/photoStorage');

const batchSize = 10;
const sources = [
  { table: 'field_photos', id: 'photo_id', folder: 'field', allowed: 'p.withdrawn_at IS NULL' },
  {
    table: 'site_media',
    id: 'media_id',
    folder: 'site',
    allowed: `p.withdrawn_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM srca.field_photos f WHERE f.photo_id = p.source_photo_id AND f.withdrawn_at IS NOT NULL
    )`,
  },
];

async function printStatus(pool) {
  for (const { table, allowed } of sources) {
    const { rows: [counts] } = await pool.query(`
      SELECT count(*) FILTER (WHERE s3_key IS NULL AND bytes IS NOT NULL AND (${allowed})) AS ready,
             count(*) FILTER (WHERE s3_key IS NOT NULL) AS in_s3,
             count(*) FILTER (WHERE s3_key IS NULL AND bytes IS NOT NULL AND NOT (${allowed})) AS withdrawn,
             count(*) FILTER (WHERE s3_key IS NULL AND bytes IS NULL) AS missing_file
        FROM srca.${table} p`);
    console.log(table, counts);
  }
}

async function copyPhotos(pool, { table, id, folder, allowed }) {
  const contentType = folder === 'field' ? "'image/jpeg'" : 'p.mime_type';
  const objectId = folder === 'field' ? 'p.client_id' : `p.${id}`;
  const byteSize = folder === 'field' ? ', s3_byte_size = octet_length(p.bytes)' : '';
  let cursor = 0;
  let copied = 0;
  for (;;) {
    const { rows } = await pool.query(`
      SELECT p.${id} AS id, ${objectId} AS object_id, p.bytes, ${contentType} AS mime
        FROM srca.${table} p
       WHERE p.${id} > $1 AND p.s3_key IS NULL AND p.bytes IS NOT NULL AND (${allowed})
       ORDER BY p.${id} LIMIT $2`, [cursor, batchSize]);
    if (!rows.length) break;
    for (const row of rows) {
      const key = photoKey(folder, row.object_id, row.bytes);
      await writeObject(key, row.bytes, row.mime);
      const result = await pool.query(`
        UPDATE srca.${table} p SET s3_key = $2${byteSize}
         WHERE p.${id} = $1 AND p.s3_key IS NULL AND p.bytes = $3 AND (${allowed})`, [row.id, key, row.bytes]);
      copied += result.rowCount;
      cursor = row.id;
    }
  }
  console.log(`${table}: recorded ${copied} S3 objects. Source blobs were retained.`);
}

async function verifyPhotos(pool, { table, id }) {
  let cursor = 0;
  let checked = 0;
  for (;;) {
    const { rows } = await pool.query(`
      SELECT ${id} AS id, s3_key FROM srca.${table}
       WHERE ${id} > $1 AND s3_key IS NOT NULL ORDER BY ${id} LIMIT $2`, [cursor, batchSize]);
    if (!rows.length) break;
    for (const row of rows) {
      const bytes = await readObject(row.s3_key);
      if (digest(bytes) !== row.s3_key.split('/').at(-1)) {
        throw new Error(`Checksum mismatch in ${table} row ${row.id}`);
      }
      checked++;
      cursor = row.id;
    }
  }
  console.log(`${table}: verified ${checked} S3 checksums without database fallback.`);
}

async function main() {
  const [action, ...extra] = process.argv.slice(2);
  const actions = { '--copy': copyPhotos, '--verify': verifyPhotos };
  if (extra.length || (action && !Object.hasOwn(actions, action))) {
    throw new Error('Usage: npm run migrate:photos [-- --copy|--verify]');
  }
  const pool = createPool();
  if (!pool) throw new Error('Set the PostgreSQL connection environment before running the migration.');
  try {
    if (action) {
      for (const source of sources) await actions[action](pool, source);
    }
    await printStatus(pool);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Photo migration stopped:', error.code || error.name, error.message);
  process.exitCode = 1;
});
