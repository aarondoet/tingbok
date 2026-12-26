---
"tingbok": patch
---

Changed how quickly an instance notices that the database connection it uses to hear about changes from other instances is lost: `/readyz` and `/metrics` show it at once, with a line in the log, instead of only after `BUS_HEARTBEAT_TIMEOUT_SECONDS`. The instance is ready again as soon as the connection is back.
