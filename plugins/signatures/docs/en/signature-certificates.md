---
title: Setting up signatures with certificates
order: 65
audience: admin
---

# Setting up signatures with certificates

With **advanced electronic signatures**, the signatures of the **Signatures** plugin are in the PDF itself. This page is for the operator of a Tingbok, who has to set up two things first: a certificate authority of your own, and a timestamp service.

## How it works

Whoever signs has just signed in again at your identity provider. Their browser then makes a key for this one signature. Tingbok certifies that the key belongs to this person, with a certificate that is valid for 10 minutes. The browser signs the PDF, a timestamp service confirms the time, and the key is thrown away.

So nobody has to keep a key, and there is nothing to revoke when somebody leaves. What you have to protect is the key of the authority.

**This gives advanced signatures, not qualified ones.** Those need a trust service provider that a state supervises. The signatures also depend on your Tingbok: its server decides whom it certifies, and the code that signs in the browser comes from it.

## 1. Make the certificate authority

You need OpenSSL 3 and a computer that you trust, best one without a network. Put the name of your organisation in place of `Example Club`:

```sh
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -aes256 -out root.key
openssl req -x509 -new -key root.key -days 3650 -subj "/CN=Example Club Root" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:1" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out root.pem
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out issuing.key
openssl req -x509 -new -key issuing.key -CA root.pem -CAkey root.key -days 1095 \
  -subj "/CN=Example Club Signatures" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out issuing.pem
cat issuing.key issuing.pem root.pem > signatures-ca.pem
```

The first command asks for a password for the root key. There are now two certificates:

- **The root** is valid for 10 years. Everybody who checks your signatures has to trust it. Keep `root.key` offline, for example on two USB drives in different places, and never put it on the server.
- **The issuing certificate** is valid for 3 years and certifies the people who sign. Only its key, in `signatures-ca.pem`, goes to Tingbok.

If your organisation has a certificate authority, let it issue the second certificate instead. The key must be P-256, P-384 or RSA with at least 2048 bits, and must have no password. The file holds the private key, then its certificate, then each certificate above it, up to the root.

## 2. Choose a timestamp service

A timestamp proves that a signature was made while its certificate was valid. It has to come from somebody else, so that nobody can say you changed the clock. Tingbok works with every service that follows RFC 3161. It sends only a checksum of the signature, never the file or a name.

Some certificate providers have public services. Read their terms first, and prefer a contract if signatures matter to you. While the service does not answer, nobody can sign at this level. The same is true if its clock and the clock of your server are more than a minute apart.

## 3. Give both to Tingbok

| Variable | Meaning |
| --- | --- |
| `SIGNATURES_CA` | Secret. The content of `signatures-ca.pem`. Like every secret it can also be a file named in `SIGNATURES_CA_FILE`, or a Docker or Kubernetes secret with the name `signatures_ca`. |
| `SIGNATURES_TIMESTAMP_URL` | The address of the timestamp service. |
| `SIGNATURES_TIMESTAMP_AUTHORIZATION` | Secret, optional. What Tingbok sends in the header `Authorization`, for example `Bearer …`. |
| `SIGNATURES_ALLOW_PRIVATE` | Optional. Hosts that may have a private address, separated by commas. With `http://` in front, a host may also be called without encryption. |

Tingbok calls public addresses with `https://` only. Many timestamp services use `http://`, which is safe here because the timestamps are signed themselves. Name such a host in the last variable. Also name the hosts of its revocation lists, if they use `http://`. The log names each list that could not be fetched. Without these lists the signatures are valid, but the timestamps are harder to check after many years. For example:

```sh
SIGNATURES_CA_FILE=/run/secrets/signatures_ca
SIGNATURES_TIMESTAMP_URL=http://time.example.org
SIGNATURES_ALLOW_PRIVATE=http://time.example.org,http://lists.example.org
```

Start Tingbok again. The advanced level can now be chosen in the settings of a meeting type, which also say until when the issuing certificate is valid. Sign a test protocol and check its signed PDF before you rely on it.

## 4. Pass on the root certificate

A PDF reader trusts your signatures only once it knows `root.pem`. Everybody can download it beside the signatures of a protocol. Better give it to people directly, or install it on the computers of your organisation. In Adobe Acrobat Reader it belongs under **Preferences → Signatures → Identities & Trusted Certificates**, where it has to be trusted for signatures.

## Replacing the issuing certificate

Do this before it expires. Make a new issuing key and certificate with the last three commands and the same root, give Tingbok the new file and start it again. Older signatures stay valid, because each PDF holds its certificates and its timestamps. With a new root, keep the old one available for those who check older files.

If somebody got hold of the issuing key, they can sign in anybody's name. Replace it at once. Then make a new root too, tell everybody to stop trusting the old one, and publish the affected protocols again so that they are signed anew.

## Limits

- The page about the signatures shows names in Latin, Greek and Cyrillic letters. Other characters appear as �. The certificate in the PDF holds the name as it is.
- A signed PDF keeps the names of those who signed, also when their personal data is deleted in Tingbok. See [Signatures](signatures.md).
