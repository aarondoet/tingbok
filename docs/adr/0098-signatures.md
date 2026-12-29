# ADR 0098: Signatures under protocols

- Status: accepted
- Date: 2026-12-28

## Context

`tingbok:signatures` lets people sign published minutes. A signature is worth something only if it is clear what was signed, that it was not changed afterwards, and that the person at the computer was the one named. Publishing already stores the PDFs of a protocol and serves the same bytes from then on. A protocol with internal parts has two: a public one and a complete one.

This is the first step, with simple electronic signatures. A second step adds certificates and signatures inside the PDF (PAdES). Qualified signatures need an external provider and are out of scope.

## Decision

**A signature is bound to the checksums of the stored files** (owner decision). When a protocol of a meeting type with roles is published, the plugin stores the SHA-256 of both PDFs. One confirmation signs both, so a signer needs the right to read the internal parts. Before each signature the files are read and compared again. The PDF export of the SDK says whether it answered with the stored file, because one that is printed anew would have other bytes.

**The published file is never changed.** Once every role has signed, a **signed copy** exists beside it: the bytes of the published file and, as an incremental update of the PDF, one more page with roles, names, times and checksums. Anybody can cut the original out of the copy and check it. The copy is made once, under the lock of the row, and kept in the storage.

**LibPDF (`@libpdf/core`) appends the page** (owner decision). It can write incremental updates, and also the signatures of the second step. It is below version 1.0, so the plugin pins it. The page embeds Noto Sans.

**Signing needs a fresh sign-in at the identity provider** (owner decision, ADR 0097). It counts for 5 minutes.

**Roles belong to a meeting type and name a people group** (owner decision). Any member can sign for the role, and nobody signs one protocol in two roles. Unique indexes hold both rules, so they are true for any number of instances. All roles of a meeting type sign at one level (owner decision, 2026-12-29), because a file that holds a certificate signature cannot take a simple one afterwards. The list of levels has one entry so far.

**A signature is final** (owner decision). Only the end of the publication makes it void, which happens in the hook of the publishing. Void ones are kept and shown to the readers of the internal parts. A request nobody has signed is deleted instead.

**A missing signature blocks nothing** (owner decision). The approval of the minutes can be required first. Other plugins learn of the last signature by an event and can fetch the copy.

**Only what is published after the setup waits** (owner decision). An editor can request signatures for an older protocol. A change of the roles reaches the protocols that nobody has signed yet.

Alternatives that were rejected:

- *A stamp in the published PDF*: rejected by the owner. It would change the file whose checksum was signed.
- *Signing the public file only, or the complete one only*: rejected by the owner. Either the internal decisions are not signed, or the public cannot check anything.
- *A confirmation without a new sign-in*: rejected by the owner. It proves only that somebody was at a browser that was signed in.
- *A fork of pdf-lib*: needs another package for fonts and another one for signatures.

## Consequences

- Whoever may read a published protocol sees who signed it, also the public. The settings, the dialog before signing and the guide say so.
- The checksum in the copy proves nothing on its own, because whoever changes a file can change the page too. The app shows the checksums on a public page, and the guide tells readers to compare with that one. The second step closes this gap.
- The public copy names only the checksum of the public file, so it does not tell that internal parts exist.
- If the identity provider does not say when somebody signed in, nobody can sign.
- While a signature is in force, the plugin objects to deleting the personal data of the signer. If an administrator goes on, the name disappears and the copy is made anew without it.
- While the meetings plugin is disabled, no approval is required.
- The embedded font has Latin, Greek and Cyrillic letters. Other characters are printed as a replacement character.
