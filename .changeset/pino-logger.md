---
"tingbok": minor
---

Added the `LOG_LEVEL` setting, which chooses the lowest level that is logged (`info` by default). Log lines are still JSON, one per line, and now also include the process id and host name.

Changed how an invalid configuration is reported at startup: it is now one JSON log entry at level `fatal` that lists every problem, not plain text.

Upgrade: if you watch for the plain-text "Invalid configuration:" message, look for the `fatal` log entry with the message "Invalid configuration" instead.
