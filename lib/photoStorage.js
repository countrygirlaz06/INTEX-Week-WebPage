const { createHash } = require('node:crypto');

let s3;
function getS3() {
  const bucket = process.env.PHOTO_S3_BUCKET?.trim();
  const region = process.env.PHOTO_S3_REGION?.trim() || process.env.AWS_REGION?.trim();
  if (!bucket || !region) throw new Error('Set PHOTO_S3_BUCKET and PHOTO_S3_REGION for S3 photo storage.');
  if (!s3 || s3.region !== region) {
    const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
    s3 = { region, client: new S3Client({ region }), GetObjectCommand, PutObjectCommand };
  }
  return { ...s3, bucket };
}

function writesEnabled() {
  return process.env.PHOTO_S3_WRITE === 'true';
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function photoKey(folder, id, bytes) {
  return `photos/${folder}/${id}/${digest(bytes)}`;
}

async function readObject(key) {
  const { client, bucket, GetObjectCommand } = getS3();
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
    abortSignal: AbortSignal.timeout(15000),
  });
  return Buffer.from(await result.Body.transformToByteArray());
}

async function writeObject(key, bytes, contentType) {
  const { client, bucket, PutObjectCommand } = getS3();
  const checksum = Buffer.from(digest(bytes), 'hex').toString('base64');
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, ChecksumSHA256: checksum,
      IfNoneMatch: '*',
    }), { abortSignal: AbortSignal.timeout(15000) });
  } catch (error) {
    // The same photo may be retried after a timeout or a failed metadata commit.
    if (error.$metadata?.httpStatusCode !== 412 || !(await readObject(key)).equals(bytes)) throw error;
  }
}

async function savedBytes(row) {
  if (!row?.s3_key) return row?.bytes ?? null;
  try {
    return await readObject(row.s3_key);
  } catch (error) {
    if (!row.bytes) throw error;
    console.warn('Reading photo from PostgreSQL after S3 read failed', error.name);
    return row.bytes;
  }
}

module.exports = { digest, photoKey, readObject, writeObject, savedBytes, writesEnabled };
