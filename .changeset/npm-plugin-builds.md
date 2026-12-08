---
"tingbok": patch
---

Fixed `npm:` plugins in `tingbok-build`: they could never be built, because npm does not publish `package-lock.json`. A plugin published to npm now locks its dependencies with a published `npm-shrinkwrap.json`.
