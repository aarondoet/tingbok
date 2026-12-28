# ADR 0093: Importing protocols

- Status: accepted
- Date: 2026-12-28

## Context

Exports exist since ADR 0073: a ZIP for one protocol, and one for a whole instance. `tingbok:import` reads them, and Markdown files from elsewhere. Three things make this more than creating protocols:

- An instance export can have many gigabytes, but a request may have 512 KB by default (`BODY_SIZE_LIMIT`).
- `M-12`, `T-4` and `P-7` are numbers of the instance that gave them. Here they belong to something else, or to nothing.
- Hundreds of protocols take minutes. A page can be closed and a connection can break in between.

## Decision

**The browser reads the files.** It unpacks the ZIP, finds the protocols, shows the preview, and sends one text or one attachment at a time. Every read stops at its limit, whatever size the archive claims, and an archive with paths that lead out of it is refused. The server trusts none of it: each step checks its input and acts for the administrator, with the same checks as in the app.

**An import has two rounds.** First every protocol is created, planned and empty, and the plugin asks for a new number for every item in its text (`ctx.protocols.issueIds`). Then the texts are written with these numbers. So a reference to a protocol further down follows too, and no text ever stands in the app with foreign numbers.

**The owner of a namespace gives the numbers** (owner decision: always new ones). `issueIds` asks the plugin that numbers motions or todos, as the compiler does, so a number is never given twice. The draft of `ctx.protocols.edit` lists the IDs of a text (`ids`) and changes items and references together (`renameIds`), so a plugin needs no parser of its own.

**The plugin remembers each step** in its database: the key of the protocol in the files, the protocol here and how far it is, and the new number for each old one. A step that runs twice, also on two instances, does its work once. The key is the protocol's id where it comes from, or the digest of a Markdown file. An import that has keys of an earlier one goes on with its numbers.

Alternatives that were rejected:

- *Uploading the ZIP*: operators would have to raise the limit to the size of the export, and the server would have to unpack an untrusted archive.
- *A job on the server*: needs the upload as well.
- *Keeping numbers that are free*: the same protocol would keep or lose its numbers depending on where it goes.

## Consequences

- The page needs JavaScript, and must stay open until the import is finished.
- Two instances in one import would mix up their numbers. A second data export is left out; single ZIPs do not name their instance, so the guide asks for one instance at a time.
- A number stays unused when an import is given up after the first round.
