---
title: Retention
order: 10
audience: admin
---

# Retention

The **Retention** plugin deletes old data by rules that you set. Without a rule nothing is deleted. It does not tell you how long to keep something; that depends on the law and on your organisation.

The page **Retention** in the navigation is for administrators and everyone with the permission `builtin:retention.manage`. It needs JavaScript.

Deleted data comes back only from a backup. Create a data export (**Administration > Data export**) first if you want to keep a readable copy.

## Rules

Each kind of data has its own rules. A rule gives an **age in days**.

| Data | The age counts from | What a purge does |
| --- | --- | --- |
| Protocols | the day of the meeting | deletes the protocol with its history, attachments and stored PDFs, and what started in it, such as its todos |
| Accounts | the last activity, or the creation of an account that was never used | deletes the account and archives its person; accounts that are still signed in are skipped |
| Leftover files | the upload | deletes files that nothing links any more |
| People | the archiving; for a guest who is not archived, the creation | forgets the person: name, email and note are removed, the number stays |

- **Protocols** have a rule per status: planned, in progress, draft or published. A published protocol is deleted as a whole; its text is never changed. A protocol that is being published is skipped.
- A rule can apply to **one meeting type**. It then replaces the rule for all others, also with **Keep**.
- **People** are forgotten only if they are archived, or are guests without a handle, and if no other data names them. Data of a plugin that is turned off is not seen: keep the todos, motions and attendance plugins on while their data matters.
- Someone whose account was deleted gets a new one at the next sign-in.

Data without rules is listed further down the page with the reason. Todos, motions and attendance, for example, go with their protocol. Plugins from other sources appear here as well; if such a plugin offers no deletion, the page says so.

**Save rules** first shows how many records are due today, with examples. Nothing is saved before you confirm.

## Mark, wait, purge

1. A run marks the records that are due. It starts every day at 02:00 UTC, or when you choose **Run now**.
2. A marked record waits for the **grace period**, 30 days by default.
3. The first run after that checks the record again. If it is still due, it is purged. If not, it loses its mark.

The list **Marked and exempt records** shows what is waiting and from when it can be purged. **Exempt** keeps a record until you lift the exemption; then its grace period starts anew. It also starts anew for a kind of data when you save its rules.

An installed plugin can object to purging a record. The record then stays marked, the list shows the reason, and each run asks again. To keep it for good, exempt it.

The list **Runs** shows what each run did. A record that could not be purged stays marked, and the next run tries it again.

## Legal holds

A **legal hold** keeps a protocol, for example during a dispute. You choose the protocol by meeting type and date, and give a reason.

- Nobody can delete the protocol, neither by hand nor by a rule.
- Its todos, motions, attendance and people stay as well.
- Only people with the permission `builtin:retention.manage` can set and lift a hold.

A plugin can set holds of its own; the list then names the plugin instead of a person. A protocol stays until every hold on it is lifted. You can lift the hold of a plugin as well, but the plugin may set it again.

After a hold is lifted, the protocol gets a grace period of its own before a rule can purge it.

If you turn the plugin off, its holds no longer apply, and no run takes place. They are still there when you turn it on again.

## Webhooks

Webhooks can subscribe to `builtin:retention/records.purged`, `builtin:retention/hold.set` and `builtin:retention/hold.lifted`. The data holds IDs only: the kind of data and the purged records, or the protocol and the plugin whose hold it is, never a reason or a title.

## What stays

- **The audit log.** The operator sets its age with `AUDIT_RETENTION_DAYS`. When a person is forgotten, the log keeps the old name, email and note until its entries are purged.
- **The mail log.** It has a setting of its own in the Mail plugin.
- **Print jobs.** The Printer plugin keeps the list of its jobs.
- **Copies elsewhere**: backups, sent mail, calendar entries, downloaded PDFs and exports.

Every change of a rule, exemption, hold and every purge is in the audit log.

## Settings

- **Grace period between marking and purging (days)** (`graceDays`, 30 by default). You find it in the plugin administration.
