# Move uploaded photos to private S3

The field app saves a photo on the phone and queues it until the phone can reach `solomonrisecare.org`. When staff sync, the phone sends the photo to its existing HTTPS upload route. The Beanstalk instance sends it to the private S3 bucket over the VPC gateway endpoint and records the object key and consent in PostgreSQL. The phone sees success after both writes complete. The Site Content photo library uses the same storage path and existing image URLs.

```text
Offline phone → queue on device
Reconnected phone → public HTTPS site → Beanstalk EC2 → S3 gateway endpoint → private S3
                                              └──→ PostgreSQL (photo metadata and consent)
```

The gateway endpoint has no additional hourly or processing fee. S3 still charges for storage and requests. The endpoint only serves resources inside the VPC in the same Region. Keep any egress that the application needs for OpenAI, Stripe, or other services. [AWS S3 gateway endpoints](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html)

## 1. Create the bucket and endpoint in Sydney

1. In **Elastic Beanstalk → src-web-env → Configuration**, record the VPC and the EC2 instance subnets under **Networking**. Under **Service access**, record the **EC2 instance profile**. Confirm the running instances use that role under **EC2 → Instances → Security**.
2. In **S3 → Create bucket**, choose a globally unique name, such as `srca-photo-storage-<unique-suffix>`, and **Asia Pacific (Sydney), ap-southeast-2**. Leave **Block all public access** on, **Object Ownership** as **Bucket owner enforced**, and default encryption as **SSE-S3**. Keep the bucket private for both field and site-library objects. Image URLs remain on the website.
3. In **VPC → Endpoints → Create endpoint**, choose **AWS services**, service `com.amazonaws.ap-southeast-2.s3` with type **Gateway**, and the Beanstalk VPC. Select the route tables actually used by the Beanstalk **instance** subnets in both AZs, including the VPC main route table if a subnet uses it implicitly. Create the endpoint, or associate the route tables with an existing S3 gateway endpoint in the VPC.
4. Wait for **Available**, then open **VPC → Route tables**. On each selected table, verify the S3 prefix-list route targets the endpoint ID. Confirm HTTPS egress from the app security group to the S3 prefix list if outbound rules are restrictive. If you use custom network ACLs, allow the connection and return traffic. The gateway endpoint has no security group of its own.

Start with the endpoint's default policy and scope access through the instance role. If you tighten the endpoint policy later, allow any other S3 buckets Beanstalk uses for deployments, logs, or platform dependencies. Otherwise those requests can be affected even though they target a different bucket. [AWS route tables and endpoint policies](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html)

## 2. Give the Beanstalk instances access

In **IAM → Roles**, open the role inside the **EC2 instance profile** from step 1. Add this identity policy, substituting your exact bucket name. The AWS SDK uses the instance role. The photo service needs access only to its object prefix.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::REPLACE_WITH_BUCKET_NAME/photos/*"
    }
  ]
}
```

This assumes a bucket and role in the same AWS account with SSE-S3. A cross-account bucket also needs to allow the role in its bucket policy. An SSE-KMS setup needs the appropriate KMS key policy and permissions. Keep the role’s existing deployment permissions. [Beanstalk instance profiles](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/concepts-roles-instance.html)

## 3. Prepare PostgreSQL and deploy

1. Take a manual RDS snapshot and wait for **Available**. Use your existing private database administration connection and the role that owns the photo tables.
2. Run the SQL migration **before** deploying or merging this change. A push to this repository’s `main` starts a production deployment. The migration adds storage columns and allows S3-only site media rows. It leaves all existing bytes in place.

   ```sh
   psql -X -v ON_ERROR_STOP=1 -f db/migrations/2026-12-03-photo-storage.sql
   ```

   Set your existing `PGHOST`, `PGDATABASE`, `PGUSER`, and RDS TLS configuration first. If the migration reaches its lock timeout, rerun it during a quiet period. The SQL is safe to run again.

3. In **Elastic Beanstalk → src-web-env → Configuration → Updates, monitoring, and logging → Edit → Environment properties**, set:

   | Property | Value |
   |---|---|
   | `PHOTO_S3_BUCKET` | Your exact bucket name |
   | `PHOTO_S3_REGION` | `ap-southeast-2` |
   | `PHOTO_S3_WRITE` | `false` |

   Deploy the updated app and wait for Beanstalk to show it healthy. This release can read both stores. New uploads still go to PostgreSQL until you enable the write flag. Test an old field photo and an old site-library photo at their existing URLs.

## 4. Verify the route and enable uploads

From a shell on a Beanstalk instance, using its instance role and a synthetic JPEG, run an S3 round trip. Replace the bucket name and local path. A console upload uses your own IAM identity and does not test the instance route.

```sh
bucket='REPLACE_WITH_BUCKET_NAME'
probe="photos/probe/$(date -u +%Y%m%dT%H%M%SZ).jpg"
aws s3api put-object --region ap-southeast-2 --bucket "$bucket" --key "$probe" \
  --body /tmp/synthetic-photo.jpg --content-type image/jpeg
aws s3api get-object --region ap-southeast-2 --bucket "$bucket" --key "$probe" /tmp/s3-photo-check.jpg
cmp /tmp/synthetic-photo.jpg /tmp/s3-photo-check.jpg
```

Remove the synthetic object using your administrator identity after the test. The app role has no delete permission.

Set `PHOTO_S3_WRITE=true` and apply. Test one upload in the Site Content photo library and one in the field app. Queue the field photo offline, reconnect and sync. Confirm the file appears in S3 and both images load on the website. Try a repeat sync and confirm the same field photo is present once. Check that staff-only field photo URLs require sign-in and that a test consent withdrawal stops the origin from serving the image. Check CloudFront policies on these routes if an old public response is cached. The existing public image routes advertise up to five minutes of caching. Invalidate a withdrawn public image URL if immediate CDN removal is needed.

## 5. Backfill the existing photos

Run from a host in the Beanstalk VPC that can reach both RDS and the S3 endpoint, ideally a Beanstalk instance using its normal instance role. Run as the app from its deployed directory, commonly `/var/app/current` on the managed Node.js platform. Provide the same database connection and TLS settings used by the application. Beanstalk environment settings are injected for the app process and may be absent from an SSH or Session Manager shell. Set the required values securely for the command, without posting credentials to chat or saving them in shell history. The script accepts `DATABASE_URL` or `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, and optional `DB_PORT`, plus the configured TLS settings and the two S3 bucket properties.

```sh
npm run migrate:photos
npm run migrate:photos -- --copy
npm run migrate:photos -- --verify
```

The first command reports counts only. The second copies in small batches, skips previously copied rows and withdrawn photos, and retains the database blobs. If interrupted, rerun it. The third reads each referenced object from S3 and compares its SHA-256 with the expected digest. It reports missing objects or mismatches even when the web app can fall back to PostgreSQL. Expect `ready: 0` after copying eligible photos. `missing_file` represents historical records with no image bytes. `withdrawn` records are intentionally left alone.

## If something fails

| Symptom | Check |
|---|---|
| Invalid column or failing photo routes right after deploy | Verify the SQL migration ran against the same RDS database used by the environment. |
| S3 `AccessDenied` | Check the running instance profile, exact bucket and prefix in IAM, endpoint policy, bucket policy, and whether the bucket uses SSE-KMS. |
| S3 timeout | Check that the bucket and endpoint are in Sydney, that the actual instance subnet route table has the endpoint route, and that DNS, outbound HTTPS, and network ACLs allow it. |
| Field photo still queued | Confirm the phone can reach the site after reconnecting. Check the upload request and Beanstalk logs. An S3 failure leaves the upload available to retry. |
| Older photo works in the browser but verification fails | The app may have used the retained database bytes. Resolve the S3 failure before retiring any old copies. |

To pause S3 writes, set `PHOTO_S3_WRITE=false` and keep the S3 bucket and region configured. This keeps saved S3-only photos readable while new ones go to PostgreSQL. Keep a version of the app with both read paths during rollback. A release from before the migration cannot read S3-only photos.

The migration does not delete any photos or remove PostgreSQL copies. After verification and the rollback window, assess data retention, backups, and whether to retire duplicated blobs separately. A DB commit failure after a successful S3 write can leave an unreferenced object. Reconcile orphaned keys against both metadata tables before any cleanup, and keep objects referenced by either table.
