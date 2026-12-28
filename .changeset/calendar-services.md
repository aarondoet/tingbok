---
"tingbok": minor
---

Added calendar services of plugins: an account can be at another service than a CalDAV server, with its own fields or with a sign-in at the service's own page.

Fixed: the switch "Show events from this calendar" was missing from the settings of your own and of shared calendars, so no calendar could be shown under "My upcoming" or in a calendar block.

Fixed: event lists show times in your time zone and language, and all-day events with their date.

For plugin authors: `registerProvider` of `builtin:calendar` adds a service. The plugin guide describes it under "A calendar service".
