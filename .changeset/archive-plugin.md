---
"@tingbok/plugin-archive": minor
---

Added the Archive plugin: it files the PDF of every published protocol in a folder in Nextcloud, on another WebDAV server or in Paperless-ngx. Administrators create these targets, with folders, file names and tags that can hold the meeting type and the date. Whoever manages a meeting type chooses a target, and whether a protocol goes there when it is published, approved or signed by everybody. A button files the protocols published earlier. If a target stops working, Tingbok tries again for about two hours and then sends the administrators a mail. Copies in an archive stay there when a protocol is unpublished or deleted in Tingbok. For a service on a private address, the operator sets `ARCHIVE_ALLOW_PRIVATE`.
