---
title: Archive
order: 18
audience: user
---

# Archive

The **Archive** plugin files the PDF of every published protocol in a place outside Tingbok: a folder in Nextcloud or on another **WebDAV** server, or the document archive **Paperless-ngx**. Administrators create these places, called targets, and each meeting type chooses which of them it uses.

It only sends files. It never reads protocols back from an archive, and never deletes one there, except where a target [replaces](#when-a-protocol-is-corrected) earlier files.

## Choosing the archive of a meeting type

Whoever manages a meeting type does this once:

1. Open the meeting type and go to **Archive**.
2. Choose **Add a target**, then the target and when it gets a protocol.
3. Save the meeting type.

| When | What is filed |
| --- | --- |
| **When it is published** | The published PDF, right after publishing. |
| **When it is approved** | The same PDF, once the minutes are approved. Needs the **Meetings** plugin. |
| **When everybody has signed** | The signed PDF, once every role has signed. Needs the **Signatures** plugin. |

Protocols that are published from then on are filed by themselves. If there are earlier ones, the section says how many and offers **File earlier protocols**. You can use this button again at any time: protocols that are there already are left out.

## The archive of one protocol

Below a published protocol, its editors see for each target whether and when it was filed, or why not. **Send to the archive** sends it again, for example after somebody deleted the file by mistake. A file that is still there is not sent twice.

## When a protocol is corrected

You correct a published protocol by unpublishing it, changing it and publishing it again. Each target has a setting for what then happens to the earlier file:

| Setting | In a folder | In Paperless-ngx |
| --- | --- | --- |
| **Keep the earlier file** | The new file lies beside the first one, with “v2” in its name, then “v3” and so on. | The new file becomes a new version of the same document. Before version 3 of Paperless-ngx, it becomes a document of its own. |
| **Replace the earlier file** | The new file takes the place of the earlier one. Whether the earlier one can be restored is up to the server. | The new file becomes a new document, and the earlier one goes to the trash. |

A file keeps its name and folder, also when the meeting type is renamed or the pattern of the target changes later.

## What stays in the archive

**A copy in the archive is out of Tingbok's hands.** It stays there when a protocol is

- unpublished or deleted,
- deleted by the **Retention** plugin after its time,
- changed because the personal data of somebody was deleted.

If a file has to go, delete it in the archive yourself. Mind this when you decide about retention periods, and when somebody asks for the deletion of their data.

## For administrators

### Creating a target

Open **Administration**, then **Plugins**, and go to **Archive targets**. Choose **Add a target**, fill in the form and save it. Then choose **Test**: Tingbok signs in to the service without filing anything.

| Field | Meaning |
| --- | --- |
| **Name** | Managers of meeting types and editors of protocols see it. |
| **Service**, **Address**, **User name** | See below. |
| **Password** or **API token** | Stored encrypted and never shown again. Leave the field empty to keep it when you change something else. If you change the address or the service, enter it again. |
| **Which PDF is filed** | The public version, unless you choose the complete one, see [Internal parts](#internal-parts). |
| **When a protocol is corrected** | Keep or replace the earlier file, see [above](#when-a-protocol-is-corrected). |
| **Folders** and **File name**, or **Title** | How protocols are sorted, see [Placeholders](#placeholders). |

If you change the address or the service, Tingbok treats the target as a new, empty one. The meeting types can then file their earlier protocols there too.

### Nextcloud and other WebDAV servers

1. Create a folder for the protocols, such as `Minutes`. An account of its own that may write only there is best.
2. In Nextcloud, open the settings of this account, go to **Security** and create an **app password**. Use it instead of the normal password.
3. The address is that of the folder. In Nextcloud it is `https://cloud.example.org/remote.php/dav/files/`, then the user name, then the folder, such as `archive/Minutes/`.

Tingbok creates the folders below it. It never overwrites a file that it did not put there: if a name is taken, it uses the next one with “v2” and so on.

### Paperless-ngx

You need version 2.17 or later. The address is that of the start page. Create the token in the profile of the account that owns the documents. The account needs the rights to view and add documents, tags, correspondents and document types, to change documents, and to delete them if the target replaces earlier files.

**Tags**, **Correspondent** and **Document type** are set for every new document. What does not exist yet is created. Paperless-ngx works on a file for a while, so it can take some minutes until a protocol counts as filed.

### Placeholders

Folders, file names, titles, tags, the correspondent and the document type can hold these placeholders:

| Placeholder | Example |
| --- | --- |
| `{type}` | `Board`, the name of the meeting type |
| `{year}`, `{month}` | `2027`, `01`, from the date of the meeting |
| `{date}` | `2027-01-05` |
| `{protocol}` | `board-2027-01-05`, as in the address of the protocol |

With the folders `{type}/{year}` and the file name `{date} {type}`, a protocol lies at `Board/2027/2027-01-05 Board.pdf`. If two protocols would get the same name, the second one also gets its `{protocol}`. Characters that some systems do not allow in names, such as `:`, become `-`.

### Internal parts

A target gets the public version of a protocol. If you choose the **complete version with internal parts**, everybody who can open the archive can read them, because the access rules of Tingbok do not apply there. Whoever manages a meeting type sees a warning when they choose such a target.

### Services on a private network

Tingbok calls public addresses with `https://` only. If your archive has a private address, such as a Paperless-ngx beside Tingbok, the operator of the instance names it in the environment variable `ARCHIVE_ALLOW_PRIVATE`:

| Value | Meaning |
| --- | --- |
| `cloud.lan` | This host may have a private address. |
| `http://paperless:8000` | The same, and it may be called without encryption. |
| `*` | Every private address may be called. |

Several entries are separated by commas.

### When a file does not arrive

If a target does not answer or refuses a file, Tingbok tries again: nine times in all, over about two hours, with longer and longer pauses. Then the file counts as failed, and all administrators get **one mail for this target**, not one for each protocol. Mails need the **Mail** plugin.

The list **Files that have not arrived** shows what is waiting or has failed, with the reason. When the problem is solved, choose **Try again** at the target. The next mail comes only if the target works again and then fails once more.

### Removing a target

Nothing more is filed there, and files that are waiting are not sent. What is in the archive stays there.
