---
"tingbok": minor
---

Added a background refresh of the groups of every signed-in user, also while they are idle: every 4 hours by default, so a short outage of the sign-in provider no longer signs out idle users, and a group change reaches idle users within that time. A user whose access the provider has revoked loses it at the next background run. The new optional setting `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` (default 14400) sets the interval; the first run comes one interval after the first start.
