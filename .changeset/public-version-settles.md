---
"tingbok": patch
---

Fixed: the public version of a protocol no longer changes when it is redacted again. Text next to a hidden internal part could form a new internal marker, so a second pass hid more than the first. The public version now settles on one result, and a text that does not settle is shown as a single hidden placeholder.
