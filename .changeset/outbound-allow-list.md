---
"tingbok": minor
---

Changed `WEBHOOK_ALLOW_PRIVATE` and `CALDAV_ALLOW_PRIVATE` to take a list. `1` still allows every private address. A list such as `mycalendar1,*.lan.example` allows only the named hosts (optionally with a port, as `host:8443`) to reach private addresses, and `*` allows every private address. Plain HTTP is allowed only to a host written with `http://` (`http://mycalendar1`), and `http://*` allows it to every host. Plain HTTP sends passwords and content unencrypted, so use it only for hosts you trust. The app checks every entry at startup and stops with a message that names the variable if one is invalid.
