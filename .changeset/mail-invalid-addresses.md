---
"tingbok": patch
---

Changed sending mail with a malformed address: when the sender in the mail settings, or the only recipient, is not a valid address (for example `minutes@example.org Office` without angle brackets), sending now fails and the delivery log says why. Before, the address was guessed, or the mail went out without a sender. Addresses such as `minutes@example.org` and `Office <minutes@example.org>` work as before.
