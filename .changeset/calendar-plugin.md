---
"tingbok": minor
---

Added the calendar plugin. People connect their own CalDAV calendar accounts in Settings → Calendars, with a test of the connection that lists the calendars found. Each calendar can be shown, used to receive events, or made the default. Passwords are stored encrypted and are never shown again. Administrators add shared accounts for team calendars, choose the shared calendar of each meeting type in its settings, and decide whether a removed event is deleted from the calendars or kept, marked as cancelled. When someone changes an event in their calendar app, the app's version replaces the change and the event is marked as changed. Other plugins can send their events to the calendars people choose; each event is updated in place, so it is never duplicated. Server addresses must be `https://` addresses of public servers. Administrators who run a calendar server on their own network can allow private addresses by setting `CALDAV_ALLOW_PRIVATE=*`.
