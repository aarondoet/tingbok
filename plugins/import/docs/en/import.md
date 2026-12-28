---
title: Import
order: 12
audience: admin
---

# Import

With the **Import** plugin administrators bring protocols into this instance: those of another Tingbok instance, and minutes that were written as Markdown files. Open **Import protocols** in the navigation.

## What you can import

- **The ZIP of a protocol**, from **Download ZIP** on its page. Take the internal version if you may: the public one lacks the internal parts.
- **The ZIP of a data export** of a whole instance (see [Data export](/docs/data-export)). The plugin takes its protocols with their attachments. Meeting types, people, groups, settings and accounts are not imported.
- **Markdown files** (`.md`), one for each meeting, chosen one by one, as a folder or in a ZIP.

You can choose several files at once, and also a folder with an unpacked export.

Choose files of **one instance at a time**. Its numbers for people, motions and todos mean something else on every other one, so files of two instances would be mixed up. A second data export is left out for this reason.

## The preview

Nothing is imported before you press the button. Until then the page shows what it found:

- **Protocols to import:** untick those you do not want.
- **Dates:** a Markdown file says its date in the front matter (`date: 2026-01-05`) or in its name (`2026-01-05 Board.md`). For all others you enter it here.
- **Meeting types:** choose where the protocols of each type in the files go. A type with the same name is suggested. You need the right to create protocols in it.
- **People:** see below.
- **Status after the import:** planned, in progress or draft.

Files that cannot be read are listed with the reason. They do not stop the others.

## People in attendance lists

Attendance lists often name people by number, such as `P-12`, and on this instance that is somebody else. The page lists these people, and you say who they are:

- Somebody **with the same handle** here is suggested. Only a data export knows handles.
- **Somebody else** lets you search for the person.
- **New guest** adds a guest with the name from the files. You can merge guests with other people later.
- **Leave out** removes the person from the list. The result says who is missing. Guests stay in the list by name.

If the files come from this same instance, everybody keeps their number and the page asks nothing. Handles in a list, such as `anna`, stay as they are.

## What changes in the text

The text arrives as it was, with these exceptions:

- **Motions and todos get new numbers.** References to them follow, also between protocols of the same import. A reference to a motion or todo that is not in the files becomes plain text.
- **A "next meeting" block whose date is over becomes a line of text**, so that no protocol is planned for it. A meeting still to come stays, and is planned as usual.
- **The date** is the one in the preview.

In Markdown files, images and other files that the text links to by a relative path become attachments. They are internal; change that in the protocol where needed.

## Which status to choose

An import **never publishes**. It sends no mails about new protocols and adds nothing to feeds. You publish a protocol on its own page.

- **Planned:** nothing happens yet. This is the safe choice.
- **In progress** and **Draft:** open todos become active, and the people responsible get reminders by mail, also about due dates that are long past. Close old todos before, or choose **Planned**.

If a meeting type writes its meetings to a calendar, imported protocols appear there too, with every status.

## When something goes wrong

Keep the page open until the import is finished. If it breaks off, or if single protocols fail, press **Try the failed ones again**, or choose the same files again: the import goes on where it stopped, and nothing is imported twice. A finished protocol is never changed by a later import. If you delete it, you can import it again.

Another file of the same Markdown minutes counts as new when its text is different.

An attachment is left out when this instance does not allow its type or size, and the result lists it.

## For operators

- Uploads are limited by `BODY_SIZE_LIMIT`, which is 512 KB by default. Raise it for the time of the import if attachments are larger, for example to `30M`. The limits of the instance for attachments apply as well.
- The browser unpacks the files and sends them one after the other, so a data export of any size works. A text may have up to 350 KB.
- One import takes up to 2,000 protocols. Unpack a larger export and choose its folders one after the other. References between protocols only follow within the same import.
- The page needs JavaScript and an address with `https:`.
