---
"tingbok": minor
---

Added groups from your identity provider. At every sign-in Tingbok stores the groups the provider sends, and while you stay signed in it checks them again every few minutes, so group changes, including removed admin rights, apply without signing out. If the provider sends no groups, a page explains this once after sign-in. Name, email address and username follow the provider as well, at sign-in and at each of these checks.

Added an end to sessions the provider no longer accepts: when a user is disabled or logged out at the provider, all of their Tingbok sessions end at the next check, and the sign-in page says that the session has ended. If the provider cannot be reached, the stored groups stay in use for up to 24 hours (configurable), after which users sign in again; the sign-in page then says that the provider could not be reached.

Upgrade: set `OIDC_ADMIN_GROUP` to the provider group whose members are admins (an instance does not start without it; the compose files require it too). Make sure the provider sends the groups: by default in the `groups` claim of the access token (see "Single sign-on" in the README for Keycloak's group mapper). Optional: `OIDC_GROUPS_CLAIM` (default `groups`), `OIDC_GROUPS_SOURCE` (`access_token`, `id_token` or `userinfo`; default `access_token`), `GROUPS_REFRESH_INTERVAL_SECONDS` (default 300) and `GROUPS_MAX_AGE_SECONDS` (default 86400, 24 hours).
