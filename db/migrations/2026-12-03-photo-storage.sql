BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep existing blobs available throughout the deployment and backfill.
ALTER TABLE srca.field_photos
  ADD COLUMN IF NOT EXISTS s3_key TEXT,
  ADD COLUMN IF NOT EXISTS s3_byte_size INTEGER CHECK (s3_byte_size > 0);
ALTER TABLE srca.site_media
  ADD COLUMN IF NOT EXISTS s3_key TEXT,
  ALTER COLUMN bytes DROP NOT NULL;

COMMIT;
