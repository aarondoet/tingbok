---
"tingbok": minor
---

Added signing in again to confirm a step. Plugins can ask for proof of who is at the computer, for example before a signature: people sign in once more at your identity provider, and that counts for 5 minutes. The provider has to support this (`prompt=login`, `max_age` and `auth_time` in the ID token); otherwise such steps are refused, and the page and the log say why. Nothing changes as long as no plugin asks for it.
