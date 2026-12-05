---
"tingbok": minor
---

Added stored files. Uploaded files (attachments, exports and template assets) are now kept outside the database, either in a directory on disk or in an S3-compatible bucket, so every instance reads and writes the same files. An upload is recorded before its bytes are written and is only linked to a change when that change is saved. Uploads that never complete, and files that no record names after a grace period, are removed by background jobs.

New settings: `STORAGE_BACKEND` (`local`, the default, or `s3`), `STORAGE_LOCAL_DIR` (the directory for the local backend), the S3 settings `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_ENDPOINT` and `STORAGE_S3_FORCE_PATH_STYLE`, the secret `STORAGE_S3_SECRET_ACCESS_KEY`, and the grace periods `STORAGE_PENDING_GRACE_SECONDS` (default 3600) and `STORAGE_ORPHAN_GRACE_SECONDS` (default 86400).

Upgrade: the local storage backend needs `STORAGE_LOCAL_DIR`, and Tingbok does not start without it. Set it to a directory that the instance can write, and on several instances make it the same shared volume on each. The Docker Compose files already create and mount one (`storage-data` at `/var/lib/tingbok/storage`); if you run your own compose file or deployment, add that volume and variable before upgrading. Back up that directory together with the database.
