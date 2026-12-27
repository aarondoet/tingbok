---
title: Printing
order: 10
audience: user
---

# Printing

The **Printing** plugin prints protocols and decision sheets on printers that an administrator has set up. The server sends the job, so your own device needs no printer driver. It is enabled on the first start, like the other built-in plugins; as long as no printer is set up, the print dialog says so.

## Printing a protocol

Choose **Print** on the protocol's page. In the dialog you choose:

- the **printer**;
- the number of **copies**, the **sides** and the **colour**. These count only where the administrator lets users change them; otherwise the printer's own settings apply;
- the **version**: the public one, or the internal one if the protocol has internal parts and you may read them.

A published protocol is printed from its stored PDF. Before that, the current text is printed with its status as a watermark.

With the **Motions** plugin, **Print decision sheet** under a motion prints its decision.

## Following a job

**Print jobs** in the navigation lists your jobs with their status:

| Status | Meaning |
| --- | --- |
| Queued | The job waits to be sent. A printer that cannot be reached is tried again, six times in all. |
| Sending, Printing | The printer is receiving the job, or has accepted it. |
| Printed | The printer has reported that it is done. |
| Aborted by the printer, Canceled | The job was stopped at the printer. |
| Not printed | The job could not be sent, or the printer refused it. |
| Status unknown | The connection broke while the job was being sent. |

**A job with an unknown status is never sent again by itself**, because it may have been printed. Look at the printer first. **Print again** sends the document once more and asks before it does.

## Setting up printers

Administrators add printers in the **Printers** section of the plugin settings:

1. Enter a **name** and the **IPP URI**, such as `ipp://printer.example.org/ipp/print` or `ipps://…` for an encrypted connection. The server that runs Tingbok must be able to reach it.
2. Choose the defaults for the sides and the colour.
3. Choose whether users may change the copies, and how many copies a job may have at most.
4. Name the **allowed groups** if not everyone may print there. The names are compared exactly, as in the access lists of meeting types. Administrators may always print.
5. Save, then use **Test connection** and **Print test page**.

Plugins can add other ways to reach a printer, such as a print service on the web. Each printer then has a choice of its **connection**, and the form asks for what that connection needs instead of an IPP URI. While the plugin is off, its printers are not offered; jobs that wait for them are tried again and then fail. They never go to another printer.

With **Add IPP attribute** a printer gets special settings that it understands, such as an output tray. They are sent with every job of that printer.

Tingbok only ever contacts the printers that are set up here. Users cannot enter addresses.

A printer on a private network address (such as `192.168.…`) is refused unless the operator allows it with the `PRINTER_ALLOW_PRIVATE` variable. An `ipp://` address uses plain HTTP, so the variable names it as `http://printer.lan`; an `ipps://` address needs only the host name. Until then, the test connection reports the printer as unreachable.

## Permissions

- **Print protocols**: every signed-in user, within the allowed groups of a printer. Printing needs the right to read the version that is printed.
- **Manage printers**: administrators.

Every print job is recorded in the audit log.

## For other plugins

Plugins print through the exports of `builtin:printer`: `printDocument` prints a protocol or a block, `printPdf` any PDF. A job of a signed-in user follows the same rules as the print dialog and appears in their job list; a job a plugin queues as the system appears in nobody's. A printed PDF cannot be printed again from the list. `jobStatus` tells where a job stands: to a user for their own jobs, and to the system for all.

A handler of `builtin:printer/job.before-queue` sees every new job before it is stored, the test page included. It may change the name, the options and the document, or refuse the job by throwing a `HookAbort`, whose reason the user reads. `builtin:printer/job.queued` and the events `builtin:printer/job.completed` and `builtin:printer/job.failed` report what became of it.

`registerTransport` adds a way to reach printers. The plugin development guide shows it.
