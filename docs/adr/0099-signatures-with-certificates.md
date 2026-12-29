# ADR 0099: Signatures with certificates

- Status: accepted
- Date: 2026-12-29

## Context

With the simple signatures of `tingbok:signatures` (ADR 0098), only Tingbok can say who signed. The second level puts the signatures into the PDF (PAdES), so that any reader that checks signatures can do so without Tingbok. An advanced electronic signature needs a key that only the signer controls, a certificate that names the signer, and, to be checked years later, a timestamp and validation data. Volunteers in a small organisation have no key of their own, and nobody there wants to manage them.

## Decision

**The key exists for one signature** (owner decision). The browser makes a P-256 key that cannot be exported, the server certifies it right after the fresh sign-in (ADR 0097), the browser signs, and the key is gone. The certificate is valid for 10 minutes and says that no revocation information exists for it (RFC 9608). So there is nothing to set up, to lose or to revoke, and somebody who leaves simply gets no new certificate.

**The authority is a secret of the operator** (owner decision). A documented OpenSSL command makes a root, whose key stays offline, and an issuing certificate. The instance gets only the issuing key, as `SIGNATURES_CA`. A certificate authority the organisation already has works too. A test runs the commands of the guide.

**Timestamps come from an external service** (owner decision, RFC 3161). It gets the checksum of a signature only. The answer has to be about this checksum, and its time within a minute of the instance's clock. Without a service the level cannot be chosen, and while it fails nobody signs.

**Signing has two steps.** `prepare` checks the rights, certifies the key and answers with the bytes to sign. `complete` checks the signatures against exactly these bytes, adds the timestamps and stores the new files. The timestamp service is asked without a lock on the row, and everything is checked again under the lock afterwards. Every change of a request deletes the attempts that are under way, so of two people who sign at once one is refused and their browser starts again. Each step writes its files into a folder of its own, and the row names the current one, so a rollback leaves the older files in place. This holds for any number of instances.

**The page about the signatures comes first.** It has an empty field for each role, before anybody signs. A signature fills the field of its role and signs the whole file as it is by then. These are the only later changes that checkers accept. The last signature also adds the validation data and a timestamp over the whole document (PAdES B-LTA). The published file is still the unchanged beginning of the copy.

**The signed PDF keeps the names** (owner decision). When the personal data of a signer is deleted, the plugin objects and says so, and then removes the name everywhere else. Any change would break every signature in the file. When the publication has ended, the signatures are void, and the deletion takes the file along.

**A higher level is for protocols that nobody has signed yet** (owner decision), and for those published from then on.

**LibPDF writes the signatures**, `pkijs` and `asn1js` the certificates. All of them are used by the server of the plugin only.

Alternatives that were rejected by the owner:

- *A lasting key, unlocked by a passkey*: needs a suitable device, a way to replace a lost one, and revocation.
- *A key service or hardware module*: the strongest protection, but every operator would need one.
- *An authority made by the plugin and kept in the database*: its root key would be online and in every backup.
- *Timestamps by the instance*: whoever runs it could date signatures back.
- *Deleting the signed PDF with the personal data of a signer*: the proof would be lost.

## Consequences

- These are advanced signatures at best, never qualified ones. The guide says so, and also that they depend on the instance: it decides whom it certifies, and it delivers the code that signs.
- PDF readers call the signatures trusted only where the root certificate was installed. Everybody can download it from the app.
- Whoever gets the issuing key can sign in anybody's name. The guide says what to do then.
- Many timestamp services and their revocation lists use plain HTTP, so the operator has to name them in `SIGNATURES_ALLOW_PRIVATE`. A list that cannot be fetched is left out with a warning in the log.
- Signing with a certificate needs a secure connection, because browsers offer keys to such pages only.
- The tests check signed files with OpenSSL, also after a change of the file and with a wrong authority. By hand, pyHanko and pdfsig found the signatures valid, also with the services of DigiCert and Sectigo. Adobe Acrobat was not tried.
