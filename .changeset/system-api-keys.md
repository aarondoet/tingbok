---
"tingbok": minor
---

Added system API keys. Admins create named keys under Administration > API keys, give each one the permissions it may hold, and optionally an expiry (30, 90 or 365 days, or a date they choose). The secret is shown once; the list then shows only its start. A key can be revoked at any time, and revoked or expired keys are refused on every instance. Each use of a key is recorded in the audit log. Keys are accepted by the plugin routes that take a token.
