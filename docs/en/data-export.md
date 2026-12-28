---
title: Data export
order: 55
audience: admin
---

# Data export

Tingbok can hand out its data in open formats: one protocol as a ZIP file, or everything the instance holds. Use it to read the data with other software, to keep an archive, or to move it elsewhere. It is not a backup: to restore an instance, back up the database and the file storage.

## The ZIP of one protocol

A protocol's page offers **Download ZIP (public version)** to everyone who may read the protocol, and **Download ZIP (internal version)** to readers of internal parts. The REST API answers the same files, see [REST API](rest-api.md). The ZIP contains:

- `protocol.public.md` or `protocol.internal.md`: the text as Markdown.
- `attachments/`: the attachments. The public version contains only the public ones.
- `manifest.json`: the format and its version, the protocol's id, status, date and meeting type, and for each attachment its name, access level, type, size and SHA-256 digest. It names no users, and the public version does not mention that internal attachments exist.

## Exporting all data

Administrators find **Data export** in the administration area. **Create export** starts the export in the background, and it can take a while on a large instance. Reload the page to see its state. Only one export can wait or run at a time.

A finished export can be downloaded **once**, by any administrator, within **24 hours**. When the whole file has been sent, or when the time is over, it is deleted from the server. If the connection breaks, you can start the download again: at once, or after about five minutes if the server did not notice the break. If your browser lost the file at the very end, create a new export.

The audit log records who requested an export, who started a download and when it was complete.

> The file contains internal text and personal data in readable form. Store it safely, and delete it when you no longer need it.

## What the export contains

- `manifest.json`: the format (`tingbok-instance`), its version, the time, the app's version, the list of data sets with their number of records, the number of protocols, and `missingFiles`, the files that the storage no longer had.
- `protocols/<name>/`: a folder for each protocol of every status, like the ZIP of one protocol, with both texts and every attachment.
- `data/core/`: meeting types with their access lists, the metadata of the protocols, user accounts, PDF templates, the instance settings and the plugin settings.
- `data/<plugin>/`: the data of the running plugins, for example people, groups, planned meetings and approvals of minutes.
- `files/`: images and fonts that settings and templates use, named by their id.

The files in `data` are JSON Lines: one record per line, with `id`, `at` (the time its age counts from), `owners` and `data`. Each data set has a `schemaVersion` in the manifest, which rises when the shape of its records changes. `formatVersion` rises only when an older reader would misread the files.

Changes made while the export runs may or may not be included.

## What is left out

- Passwords, tokens, keys and other secrets, sessions, API keys, webhook endpoints and calendar accounts. For a secret setting of a plugin, the export says only that it is set.
- Data that Tingbok builds from the protocols' text, such as todos, motions, attendance and the search index. The text contains it.
- The logs (audit, mail and print) and the earlier versions of protocols and PDF templates.
- The data of plugins that are switched off.

## Importing an export

Administrators can bring the protocols of an export into another instance with the official plugin **Import** (`tingbok:import`). It takes the protocols and their attachments, not the other data.

## For operators

- The instance that builds the export writes the file to its temporary directory first (`TMPDIR`, usually `/tmp`). It needs room for the whole file.
- With an S3 bucket, large files are uploaded in parts. Add a lifecycle rule that aborts incomplete multipart uploads after a day: an upload cut off by a crash leaves parts behind that no list shows.
- An export of more than 4 GB uses the ZIP64 format. Current tools read it. If a built-in archive program refuses the file, try another one, such as 7-Zip.
