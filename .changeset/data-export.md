---
"tingbok": minor
---

Added downloading a protocol as a ZIP file with its Markdown text, its attachments and a machine-readable description, on the protocol's page and through the REST API (`GET /api/v1/protocols/{id}/export.zip`). It gives the public version by default, and the internal version to those who may read it.

Added the data export for administrators: the page "Data export" creates one ZIP file with all protocols, attachments, meeting types, accounts, settings, people, groups, planned meetings and approvals, in a documented format. Passwords, tokens and other secrets are never included. The file is built in the background, can be downloaded once within 24 hours, and every request and download is in the audit log.

For operators: the export needs room for the whole file in the temporary directory of the instance that builds it. If your files are in an S3 bucket, add a lifecycle rule that aborts incomplete multipart uploads.
