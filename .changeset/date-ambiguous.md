---
"tingbok": minor
---

Added a critical check for protocols that share a meeting type and a date and time with another protocol: their order is unclear, so the check is shown in the editor and blocks publishing until one of the two has a different date or time.

Upgrade: if two existing protocols of the same meeting type share a date and time, publishing one of them now stops with this check. Change the date or time of one of them.
