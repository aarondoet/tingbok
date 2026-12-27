---
title: Mail
order: 10
audience: user
---

# Mail

The **Mail** plugin sends mail. When a protocol is published, it sends the stored PDF of that version to the recipients of the protocol's meeting type: the public version to public recipients, the internal version to internal ones. Administrators can also send a test mail, and other plugins can send mail through a small programmatic interface.

Mail needs a mail server (SMTP), or a plugin that sends the mail through a service. Without either, nothing is sent, and publishing still works.

## Settings

**Global settings** (administrators):

- **SMTP server**: host, port (587 by default), security (`starttls`, `tls` or `none`), user, password and the sender address. The password is a secret: it is never shown again after it is saved, and it can also be given as a file or a Docker or Kubernetes secret, like the other secrets of the instance.
- **Sends per minute** (60 by default, at most 10 000): the limit on all mail the instance sends. Mail above the limit waits for the next minute.
- **Keep the delivery log for (days)** (90 by default, at most 3 650): older log rows are removed once a day, with the files they still hold.

- **Send through**: appears on the administration page once a plugin offers another way to send mail, such as the service of a mail provider. The choice applies to every mail of the instance. Mail never falls back to the SMTP server by itself: while the plugin is off or its settings are incomplete, waiting mails are tried again and then marked as failed, and you can send them again from the log.

**Settings of a meeting type** (everyone who manages the type), in the **Mail** section of the meeting type's page:

- **Recipients**: one line per recipient. A recipient is an email address, or a handle of a person or people group from the People plugin (for example `@ada`). A group sends to its members; archived people are skipped. Each recipient has an access level: **public** receives the public PDF, **internal** receives the internal PDF. A public recipient never receives the internal PDF. An internal recipient receives the internal parts by mail even without access to the meeting type, so check these entries with care. Plugins can add more kinds of recipients, such as the holders of an office; the form then asks for the **kind of recipient** first. An entry that is neither an address nor a handle is refused; a handle that is unknown or archived, any handle while the People plugin is disabled, or a kind of recipient whose plugin is off, is saved with a warning.
- **Dry run**: the mails are written to the log as *dry run* and nothing is sent. Use it to check the recipients before a live run.
- **Templates**: a subject and a body for each language of the instance. A type with recipients needs one complete template, in any language; the others are optional. A recipient gets the template in its own language when that is complete, otherwise the English one, otherwise the first complete one in the order of the language codes.

Templates use Liquid syntax. The variables are `protocol.id`, `protocol.slug`, `protocol.title`, `protocol.date`, `type.name`, `access` (`public` or `internal`), `recipient.address` and `recipient.locale`. For example: `Minutes: {{ protocol.title }}`. A template that cannot be rendered, for example because a tag is not closed or a filter does not exist, is refused with the reason at its field. A misspelled variable is not an error: it comes out empty. Templates cannot include files.

## What is sent

When a protocol is published, every recipient of its meeting type gets one mail. A mail is sent once per protocol version and recipient: publishing the same version again queues nothing new. A recipient that cannot be mailed is written to the log with the reason, and nothing is sent to it:

- the address is not valid, or the handle is unknown;
- the person or people group is archived, or the person has no email address;
- the stored PDF of that version is missing.

Only a published protocol is mailed. A meeting type without recipients is not mailed.

## Delivery log and retries

The **Mail delivery log** on the administration page lists the newest mail with its recipient, copies, subject, the plugin that sent it, status, attempts and the last error. The statuses are *Queued*, *Sending*, *Sent*, *Failed*, *Not sent* (a recipient that cannot be mailed) and *Dry run*.

A mail that fails is tried again after 1, 2, 4 and 8 minutes: five attempts in all. After the last attempt it is *Failed*. A failed mail can be sent again from the log with **Retry**, as long as its text is still kept. The log keeps the recipient, subject, status, attempts, last error and the idempotency key of each mail. The text of a mail and its attachments are kept only while the mail is waiting or has failed; once it is sent, they are removed.

**Send a test mail** sends a short fixed message to one address, so you can check the SMTP settings. It appears in the log like any other mail.

## Invitations and agenda-lock notices

A meeting type can send mail from its **rules** (see the meeting type's rule editor):

- **Send an invitation** sends the meeting's agenda to its recipients when the rule fires. The agenda is the protocol's *public* version, so no internal part leaves the instance. Each invitation rule has its own recipients and its own subject and body.
- **Send an agenda-lock notice** tells its recipients that the agenda is locked. Place it on a rule whose trigger is **After the agenda is locked**: it is sent once the agenda has been locked, after the rule's offset if it has one. It has its own recipients and text, too.

Both rules use the same settings as the publish mailing: one line per recipient (an address, a handle or the recipients of a plugin), and a complete subject and body in at least one language. The templates may also use `{{ agenda }}`, the public agenda text. A rule with a template that cannot be rendered is not saved. Each invitation is queued once per rule run and recipient, so a rule that fires again queues nothing new. Mails are sent after the run has been saved.

In the rule editor, **Preview** renders the invitation or notice for a protocol of the type in the language you choose, without sending anything. **Send a test to me** sends it to your own address, so you can check how it looks. Everyone who manages the meeting type can use both.

While the Calendar plugin is on, an invitation carries a calendar file (ICS) with the date and time of the meeting.

## For other plugins

Plugins call `sendMail` from the `builtin:mail` exports. It takes a recipient address, a subject, a text or HTML body, optional copies (`cc`), an address for answers (`replyTo`), attachments, a locale and an **idempotency key** of up to 200 characters. A key that was used before queues nothing new and returns the earlier mail, so a retried call never sends twice. The call fails while mail is not set up. A plugin that can do without mail asks `isConfigured` first. The log names the plugin that called.

`registerTransport` adds a way to send mail, and `registerRecipientType` a kind of recipients. The plugin development guide shows both.

The mail plugin also declares three hook points. Their payloads carry the mail's context (kind, sending plugin, protocol, meeting type, person). The sent and failed payloads carry no address:

- `builtin:mail/mail.before-queue` (before): runs for each new mail before anything is stored. A handler may change `to`, `cc`, `replyTo`, `subject`, `text`, `html` and `attachments`, or veto the mail by throwing a `HookAbort`. A vetoed mail gets no log row and no stored file; its audit entry `vetoed` names the reason. A mail that will be sent must still have email addresses as its recipients.
- `builtin:mail/mail.sent` (after): recorded in the same transaction as the sent status, so it is delivered once the status is committed, at least once. It carries the delivery id, the kind and the context, but no address and no error text.
- `builtin:mail/mail.failed` (after): recorded for each failed attempt, with `final` set when no attempt is left. Same payload as `mail.sent`, plus `final`.

A `before-queue` handler may run again for a mail whose key is already queued by a concurrent call, so it must be free of side effects.
