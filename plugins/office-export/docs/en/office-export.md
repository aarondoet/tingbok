---
title: Office export
order: 10
audience: user
---

# Office export

With the **Office export** plugin you download a protocol as a file for Word (`.docx`) or for LibreOffice and other OpenDocument programs (`.odt`), for example to go on working with the text.

## Downloading a protocol

The links stand beside **Download PDF**, on the page of a protocol and on its public page:

- **Download for Word**
- **Download for LibreOffice**

People who may read the internal parts also get links to the **internal version**. The rules are those of the PDF: whoever may not read a protocol cannot download it, and in the public version an internal part shows its public title only.

A published protocol gives its published text. A draft gives the text as it is now, with the word "Draft" below the title.

## Downloading one block

One motion, todo or other block with an ID has an address too. No page links to it, so put it together yourself, after the address of the site:

`/api/v1/plugins/tingbok/office-export/protocols/<protocol>/blocks/<ID>/export.docx`

`<protocol>` is the last part of the address of the protocol's page, and `<ID>` the ID of the block, such as `M-12`. For OpenDocument, end the address with `export.odt`. This is always the public version.

## What the file looks like

The file has everything that stands in the PDF: headings, lists, tables, images, motions, todos and the sections that other plugins add. Headings are real headings, so the program can show an outline.

It does not look like the PDF. It uses the plain styles of the program, which you can change there. These parts of the PDF are missing:

- colours, fonts and page layout of the PDF template;
- the header and the footer with the page numbers;
- the frame around internal parts. In the internal version they are indented instead.

What you change in the file does not come back into the protocol.

## If a download fails

- **"There is no such document, or you may not read it":** check the address, or sign in.
- **"Too many downloads":** 30 files a minute are possible for each person, or for each network address without signing in. Wait a minute.
- **"The document could not be made in time":** the protocol is very long or has very large images. Download the PDF instead, or make the images smaller.

## For administrators

The plugin has no settings. The files are made by [Pandoc](https://pandoc.org) 3.15, a free program (GPL) that the image builder downloads from its release page and puts into your image with the plugin. The image grows by about 180 MB.

Each instance makes at most two files at the same time. Usually a file takes less than a second; large images take longer. One conversion can use up to 1 GB of memory, but most need about 200 MB. Pandoc runs without access to the network, to files or to the app's settings, and is stopped after 30 seconds.

There are builds for x64 and ARM64 processors.
