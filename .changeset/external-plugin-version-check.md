---
"tingbok": patch
---

Fixed `tingbok-plugin check --host` so that it enforces the version rules for plugins in their own repository: the public API is compared with the newest release tag `vX.Y.Z` of that repository (or the commit in `BASE`). Before, every such plugin counted as new.
