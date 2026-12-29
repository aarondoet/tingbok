---
title: Signatures
order: 17
audience: user
---

# Signatures

With the **Signatures** plugin, published protocols are signed in Tingbok, for example by the chair and the minute taker. Everybody who may read a protocol sees who signed it, and can download a signed PDF. The plugin builds on **People**, which has to be enabled.

There are two levels, and each meeting type uses one of them:

- **Simple electronic signatures** show who signed which file and when, as recorded by your Tingbok.
- **Advanced electronic signatures** are in the PDF itself, each with a certificate. Any PDF reader that checks signatures can tell who signed and whether the file was changed, also without your Tingbok. The operator has to [set them up](signature-certificates.md) first.

**Neither is a qualified electronic signature**, which the law treats like a signature by hand. Which level is enough for your minutes is up to your statutes and the law.

## Signing a protocol

If you are in the people group of a role, you get a mail as soon as a protocol can be signed. You also find it under **To sign** in the navigation.

1. Open the protocol. The part **Signatures** stands below its text.
2. Read what you sign. The links lead to the published files.
3. Choose **Sign in again**. Being signed in is not enough, because somebody else may be at your computer. It counts for 5 minutes in this browser.
4. If you can sign for several roles, choose one. Nobody can sign the same protocol in two roles.
5. Choose **Sign as …** and confirm.

If a protocol has internal parts, there are two files: the public version and the complete one. Your signature covers both, so you need the right to read the internal parts.

With advanced signatures, your browser makes a key for this one signature and signs both files with it. The key never leaves your browser and is gone afterwards, so there is nothing for you to set up or to keep. This needs an address that starts with `https://`. If somebody else signs at the same moment, your browser tries again by itself.

**You cannot take a signature back.** If the minutes are wrong, somebody has to [unpublish](#when-a-protocol-is-unpublished) them. Signing needs JavaScript; seeing the signatures does not.

## Who has signed

Below the title of a protocol stands who has signed and which signatures are missing. Beside the PDF, the link **Signatures** leads to a page with the times and the checksums of the signed files. **Everybody who may read the published protocol sees all this**, so for public protocols that is everybody.

A missing signature blocks nothing: the protocol stays published.

## The signed PDF

Once every role has signed, there is a **Signed PDF** beside the PDF. It has the pages of the published PDF and one page more, with the role, the name and the time of each signature. The published PDF itself stays as it is. Readers of the internal parts also get a signed PDF of the complete version.

### Checking a signed PDF

**With advanced signatures**, open the file in a PDF reader that checks signatures, such as Adobe Acrobat Reader or Okular. It shows each signature with its name and time, and says whether the file was changed. It calls a signature trusted only once it knows the **root certificate**, which you can download beside the signatures in Tingbok. Install it only if you got it from there or from the operator directly.

**With simple signatures**, compare the checksum. The signed PDF starts with the published file, byte for byte. Its last page says how many bytes that is, and which checksum (SHA-256) they must have. On Linux or macOS, with 48213 as the number of bytes:

```sh
head -c 48213 minutes-signed.pdf | sha256sum
```

On macOS, write `shasum -a 256` instead of `sha256sum`. Then compare the result with the checksum on the page about the signatures in Tingbok, not only with the one in the file: whoever changes a file can change the page in it too.

The last page can show names in Latin, Greek and Cyrillic letters. Other characters, such as Chinese ones, appear as �. In Tingbok itself they are shown.

## When a protocol is unpublished

Unpublishing a protocol makes its signatures void, also if nothing is changed. Once it is published again, everybody has to sign again. Readers of the internal parts still see the earlier signatures, marked as void.

## Setting up the roles

Whoever manages a meeting type adds its roles there, under **Signatures**.

| Setting | Meaning |
| --- | --- |
| **Name** | The role, such as Chair. It stands beside the signature. |
| **Who may sign** | A people group. Any one of its members can sign for the role, so add deputies to it. Members need an account. |
| **Level of the signatures** | Simple or advanced, the same for all roles. The advanced level can be chosen once the operator has [set it up](signature-certificates.md). |
| **Only once the minutes are approved** | The protocol waits for its approval first. This needs the **Meetings** plugin; while that is disabled, protocols can be signed at once. |
| **Days until the reminder** | Whoever can still sign by then gets one more mail. 0 for no reminder. |

Roles apply to protocols that are published from then on. For an older one, an editor chooses **Request signatures** on its page. Later changes also apply to protocols that nobody has signed yet; a protocol with a signature keeps its roles and its level.

## Mails

Mails need the **Mail** plugin. Without it, tell the people yourself: they find the protocols under **To sign**. The mails name the protocol and the role, and hold no text of the minutes. Reminders respect the settings of each person.

## Personal data

A signature holds the name as it was when the person signed. While it is in force, the plugin objects when somebody wants to delete the personal data of that person. An administrator can go on with a reason. Then the name is removed, also from a signed PDF with simple signatures, and the signature stays without it.

**A signed PDF with advanced signatures keeps the name.** Any change would make every signature in it invalid, and the file is the proof that the protocol was signed. In all other places the name is removed. Whoever signs is told so before. The name also stays in the files that people have downloaded. If the publication has ended, the signatures are void, and the PDF is deleted together with the name.

## For administrators

Signing needs an identity provider that asks for a new sign-in and says when it happened. If it does not, nobody can sign, and the page **Sign in again** says why. The section about signing in again in the README of Tingbok explains what to set.
