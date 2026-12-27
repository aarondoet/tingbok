---
"tingbok": patch
---

Fixed the conformance checks for plugin authors: they failed for a dependency range such as `^0.13.0`. They now also try the version of the dependency that the test gives them.
