---
"tingbok": patch
---

Fixed a missing explanation when a session ends: if a session ended in the background (for example because the identity provider no longer accepts the account, or by "Sign out everywhere else" in another browser), the user was signed out without a message. The next page they open now leads to the sign-in page, which says that the session has ended.
