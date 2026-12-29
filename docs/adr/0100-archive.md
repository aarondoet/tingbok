# ADR 0100: Filing published protocols in an archive

- Status: accepted
- Date: 2026-12-29

## Context

Many organisations keep their minutes in a place of their own, such as a folder in Nextcloud or the document archive Paperless-ngx. Somebody downloads each PDF and files it by hand. `tingbok:archive` does this by itself. A copy outside Tingbok is no longer under its access rules or its retention periods, both services can fail for hours, and several instances may work on the same file.

## Decision

**Administrators create targets, meeting types choose among them** (owner decision). A target has the address, the login, which PDF it gets and how files are sorted. Whoever manages a meeting type chooses targets and the moment: published, approved or signed. The last one sends the signed PDF.

**The pattern belongs to the target** (owner decision). Folders, file name or title, tags, correspondent and document type can hold placeholders for the meeting type, the date and the protocol. A value never adds a folder: only the slashes of the pattern do. The path of a protocol is decided once for each target, so a later change of a name does not scatter its versions.

**A target gets the public PDF**, unless an administrator chooses the complete one. Then the interface warns in both places that the internal parts leave Tingbok. The file is always one that Tingbok keeps, never one that is printed anew, because the same protocol has to give the same bytes.

**Each target says what a correction does** (owner decision): keep the earlier file or replace it. In a folder, a kept file stays and the new one lies beside it. In Paperless-ngx, it becomes a new version of the document (since version 3). To replace there means a new document, with the earlier one in the trash, because Paperless-ngx cannot exchange the content of a document.

**One row for each protocol, target and content.** It is written before anything is sent, so an event that arrives twice makes one upload. A job sends the file. It claims the row for 15 minutes, and of two instances one wins. Before it uploads, it looks whether exactly this file is there already, by its content or its checksum. So an attempt that broke off after the upload makes no second copy. The plugin never overwrites a file in a folder that it did not put there.

**Paperless-ngx takes a file and works on it later.** The upload gives a task, and a later attempt of the job asks what became of it. No request waits for the result.

**Nine attempts within about two hours.** Then the file is marked as failed, and all administrators get one mail for the target, not for the file (owner decision). The next mail comes only after the target worked again. Editors see the state below the protocol, and administrators see all files that have not arrived.

**Protocols that were published before** are not sent by themselves (owner decision). A button in the meeting type sends all that are missing, after saying how many.

Alternatives that were rejected by the owner:

- *Always replacing, or always keeping, the earlier file*: a folder for members needs the one, an archive the other.
- *Sending all earlier protocols at once*: a wrong folder would receive everything.
- *Patterns of the meeting types*: their managers could write anywhere the account of the target may write.

## Consequences

- **A copy in the archive stays** when a protocol is unpublished, deleted, removed by its retention period or changed because personal data was deleted. The guide says so. The plugin never deletes in an archive, except the document that a target replaces.
- The unchanged app and SDK were enough. The plugin uses the outgoing requests with their check of addresses, so a service on a private address has to be named in `ARCHIVE_ALLOW_PRIVATE`.
- The tests use a small WebDAV server and a stand-in for Paperless-ngx, written after the source of its version 3.6. By hand, the plugin filed, corrected and replaced documents in Nextcloud 35 and Paperless-ngx 3.6.3. Version 2 of Paperless-ngx was only read about, not tried.
