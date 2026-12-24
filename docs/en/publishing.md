---
title: Publishing and PDF
order: 80
audience: user
---

# Publishing and PDF

Publishing makes a protocol final: its text is frozen, its PDF is stored, and whoever waits for it is told.

## Before you publish

Only a **draft** can be published, so choose **Compile draft** first. Then choose **Publish…**. The dialog shows what still matters:

- **Problems that block publishing.** Errors must be fixed, or ignored with a reason; critical problems must be fixed. Many have a quick fix right there, and **Go to text** takes you to the place. Warnings and information never block. See [Diagnostics](diagnostics.md).
- **Ignored errors** with their reasons, so you can check them once more.
- **The public version.** Everyone without internal access sees that one. Check it with **View as public** in the editor.
- **Search engines**: whether they may list the public page.

## What happens when you publish

1. The todos, motions and meetings are brought in line with the text one last time.
2. The editors close for everyone, and the PDF is made. A protocol with internal parts gets two: a public one and an internal one.
3. The text and the PDFs are stored and the protocol is **published**. Todos and motions lose their draft mark.
4. Then the rest follows, depending on the plugins and settings: mail to the recipients, calendar events, planned protocols for the next meetings, webhooks.

Either all of it is published or nothing: if a step before the last fails, the protocol is a draft again and the dialog says why.

## Who can read it

A published protocol can be read by everyone who may read its meeting type. If the meeting type allows reading without signing in, it also has a public page that anyone with the address can open. That page only ever shows the public version. [Search engines and link previews](search-engines.md) explains how to keep it out of search results.

## Correcting a published protocol

Nobody can edit a published protocol. People with **Manage** access to the meeting type can choose **Unpublish**: the protocol becomes a draft again and its stored PDFs are removed. After the correction, publish it again. The history keeps every published version. Mail that was sent cannot be called back.

## Deleting a protocol

People with **Manage** access to the meeting type can choose **Delete protocol** on its page, in any status except while it is being published. The text, the history, the attachments and the stored PDFs are gone for good, and so is what started in the protocol, such as its todos. Only a backup brings them back. Copies that were sent or downloaded are not affected.

The **Retention** plugin can delete old protocols by rules, and a legal hold there prevents every deletion.

## PDFs

**Download PDF** gives the public version, and **Download the internal PDF** the internal one, if you may read it. Before publishing, the PDF is made from the current text and carries its status as a watermark, such as "DRAFT". After publishing, everyone gets the stored file, which never changes. The internal version says on its pages that it is not for distribution.

Plugins have PDFs of their own, such as the decision sheet of a motion.

The PDFs are set in Liberation Sans, which ships with the app and is embedded in every PDF. An administrator can set `PDF_FONT_PATH` to a font file (TrueType, OpenType, WOFF or WOFF2) instead, for example one with the characters of a script that Liberation Sans lacks. It applies to every template, and the instance reads it at the first PDF after a restart. PDFs that are already stored keep the font they were made with.

## PDF templates

Administrators design the PDFs under **Administration > PDF templates**. A template has four texts: the page and the header and footer (HTML with Liquid placeholders), and a style sheet (CSS). The page lists the placeholders, and a preview shows a sample protocol as you type. Logos and fonts are uploaded as assets of the template, because a PDF never loads anything from the internet.

- Every save is a new version of the template. PDFs that are already stored do not change.
- **Reset to default** brings back the built-in texts as a new version.
- Each meeting type chooses its template in its settings. Without a choice, the built-in one is used.
