---
"tingbok": patch
---

Fixed the printer settings losing entries when they were changed before they had finished loading: a printer added too early disappeared, and saving too early, or after the settings failed to load, removed the configured printers. The settings can now be changed and saved only once they have loaded.
