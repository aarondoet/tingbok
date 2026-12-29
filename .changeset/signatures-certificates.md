---
"@tingbok/plugin-signatures": minor
---

Added advanced electronic signatures to the Signatures plugin. The signatures are then in the signed PDF itself, each with a certificate and a timestamp, so any PDF reader that checks signatures can tell who signed and whether the file was changed. Signers have nothing to set up: they sign in again as before, and their browser does the rest. The level is chosen for each meeting type.

Upgrade: nothing changes until you set the level up. For that you need a certificate authority of your own, which you make with a few commands, and a timestamp service. The new guide "Setting up signatures with certificates" describes both.
