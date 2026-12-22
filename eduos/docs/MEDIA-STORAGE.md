# Student History Media: storage and malware scanning (MEDIA-01–03, TC-02 documents)

Photos on student history items are stored in a **private S3-compatible
bucket** and **scanned by ClamAV** before anyone can see them. Photos stay off
until both are configured and the superintendent turns them on (Student
history → Photos in student history).

## What happens to a photo

1. A teacher (or the school's leader) adds a photo to an item that isn't
   published yet, with a description (alt text, required) and an optional
   caption. The browser sends it to EduOS, not to the bucket.
2. EduOS checks the district's limits: photos on, size per photo, photos per
   item, total per student. Failed or blocked photos don't count.
3. ClamAV scans the upload. Anything other than a clean answer, including
   ClamAV being unreachable, refuses the photo (fails closed).
4. The image is decoded as the type it claims (JPEG, PNG or WebP; a mismatch is
   refused), turned upright, fitted inside 2400 px and re-encoded from its
   pixels. That drops EXIF (camera, time, **GPS location**), XMP, comments,
   thumbnails and trailing data.
5. ClamAV scans the processed photo. Only that processed file is written to the
   bucket. The original is never stored.
6. The photo appears with the item, to exactly the people who can see the item,
   once it is published. Each view goes through EduOS, which checks the viewer
   and redirects to a **60-second** presigned link (`Cache-Control: no-store`,
   `Referrer-Policy: no-referrer`). Storage keys never reach a browser.

Downloads of a student's history (TC-05 export) list each photo's description
and caption; the image files aren't included.

## Family photos (MEDIA-02)

A guardian adds photos to a family memory they've sent for review, through
exactly the same checks. Only that guardian (while it's pending, and while no
custody restriction applies) can add them; the guardian and the school's
reviewer (principal, vice principal, superintendent) can see them while it's
pending. Approval puts the photos on the published family memory, where
exactly the people who can see that memory see them. If the memory is
withdrawn or rejected, its photos stop counting toward the student's total and
are deleted from the bucket.

## Guardian documents (TC-02)

The district may enable guardian document contributions separately from photos.
The first release accepts **UTF-8 plain-text `.txt` only**, up to the district's
per-file limit (maximum 5 MB) and document-count limit per contribution. Files
are validated as strict UTF-8, reject control and bidirectional override
characters, scanned by ClamAV (unavailable scanner means fail closed), and
stored only in the private bucket. Downloads are authorized by the same pending
contribution reviewer/guardian rules or, after approval, by the published
history entry's audience. Every download is forced to `attachment` with
`X-Content-Type-Options: nosniff`, a restrictive CSP and `Cache-Control:
no-store`; documents are never rendered inline. Rejected or withdrawn
contributions mark document assets failed and delete their objects. Document
bytes count against the same district-set per-student storage quota as photos.

The superintendent controls document enablement, maximum file size and
maximum documents per contribution through the district document policy.
Donations do not change any of these limits.

**Not accepted:** PDF, DOCX, macro-enabled Office files, HTML, archives,
executables and video. ClamAV alone does not sanitize active content; PDF and
Office support must wait for a separately configured and tested sanitizer.

## Time Capsule photos (MEDIA-03)

A capsule's owner adds their own photos to it while it's a draft, beside the
message, through the same checks; photos already on the history items placed
in the capsule come along with them. The owner sees them while drafting.
Recipients see nothing, not even that photos exist, until the capsule is
released to them, exactly like the rest of its contents; withheld items keep
their photos withheld. Sealing stops changes. Cancelling a capsule deletes the
owner's own photos from the bucket (photos that belong to history items stay
with those items). Capsule photos count toward the student's total.

## Setting it up

### Bucket

Any S3-compatible service: AWS S3, Cloudflare R2, Backblaze B2, Wasabi or
MinIO. Create a bucket that is **private** (block all public access; no public
policy; no website hosting) and, where offered, turn on default encryption and
versioning. No CORS rules are needed: browsers never write to the bucket.

Create credentials that can only `PutObject`, `GetObject` and `DeleteObject`
on that bucket (no listing, no other buckets). Then set on the API:

| Setting | Example |
| --- | --- |
| `MEDIA_S3_ENDPOINT` | `https://s3.us-east-1.amazonaws.com`, `https://<account>.r2.cloudflarestorage.com`, `https://s3.us-west-004.backblazeb2.com`, `https://minio.district.internal` (must be https) |
| `MEDIA_S3_REGION` | `us-east-1` (R2: `auto`) |
| `MEDIA_S3_BUCKET` | `district-eduos-media` |
| `MEDIA_S3_PATH_STYLE` | `true` for MinIO and R2; leave unset for AWS |
| `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY` | the credentials above (keep them in the secrets store, never in the repository) |
| `HISTORY_ARCHIVE_STORAGE_CLASS` | optional (TC-08): `STANDARD_IA`, `GLACIER_IR` or `ONEZONE_IA`; old history photos move there in place. See `HISTORY-PRESERVATION.md` |
| `HISTORY_PRESERVE_INTERVAL_SECONDS` | optional (TC-08): run the integrity check inside the API every N seconds (default 0: use `npm run history:preserve` from cron) |

### ClamAV

Run `clamd` where the API can reach it on TCP and where `freshclam` can update
its signatures. For example, alongside the compose stack:

```yaml
  clamav:
    image: clamav/clamav:stable   # pin by digest in production
    networks: [scan]
    restart: unless-stopped
```

with the `app` service also on the `scan` network (which needs outbound access
for signature updates; the database network stays internal). Then set:

| Setting | Example |
| --- | --- |
| `CLAMAV_HOST` | `clamav` |
| `CLAMAV_PORT` | `3310` |

`clamd`'s default `StreamMaxLength` (25 MB) is above the largest photo EduOS
accepts (20 MB).

The same scanner checks enrollment documents (`src/enrollment-routes.js`,
PDF, PNG or JPEG up to 2 MB), which stay in the database rather than the
bucket. Without `CLAMAV_HOST`, or with ClamAV unreachable, families can't
upload enrollment documents: the upload is refused (`scanning_not_configured`
or `scanning_unavailable`) and nothing is stored. An infected file is refused
with `file_failed_virus_scan` and the refusal is audited.

Each stored document records when it passed ClamAV (`scanned_at`,
`db/373_enrollment_document_scanned_at.sql`). Documents stored before uploads
were scanned have no `scanned_at`, and none is backfilled: the first time
someone opens one (`GET /api/enrollment/documents/:id`, after the usual access
check, so a caller who can't see it triggers no scan), its stored bytes are
scanned first, with the same results as an upload:

- clean: it opens, and when a school leader opened it `scanned_at` is set, so
  it opens without a scan from then on (a family opening its own document is
  scanned each time, because only the school's leaders may update the row);
- infected: refused with `file_failed_virus_scan` and audited (`blocked`,
  `enrollment_document`, outcome failure). The document, its review status and
  `scanned_at` are left as they are; the district decides what to do with it;
- ClamAV unreachable or not configured: refused with `scanning_unavailable` or
  `scanning_not_configured`, and nothing changes, so it opens once a scan
  passes.

Documents that have `scanned_at` open without ClamAV.

### Turning photos on

The superintendent sets, under Student history → Photos in student history:
photos on or off, largest photo (default 10 MB, up to 20 MB), photos per item
(default 6), and total per student (default 250 MB, up to 5 GB). These limits
are the district's alone.

## Not yet

* **Richer documents.** Guardian `.txt` contributions are implemented as above.
  PDF and DOCX remain disabled until active content can be safely sanitized,
  scanned before and after processing, and covered by fail-closed integration tests.
* **Video.** Upload remains disabled until a configured transcoding/sanitization
  adapter can produce a safe derivative, enforce district size/duration limits,
  strip location/device metadata, scan both source and derivative, and fail
  closed when processing is unavailable. Video metadata must not imply the
  underlying media has been scanned or approved.
* **Deleting** a photo after publication follows the district's records rules
  (TC-08 retention work).
