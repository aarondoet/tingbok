---
"tingbok": patch
---

Changed: Tingbok now serves only the sign-in callback of its authentication endpoints under `/api/auth/`; every other path there answers 404. A sign-in that fails before Tingbok knows where it started now returns to the sign-in page with a message, instead of a bare error page.
