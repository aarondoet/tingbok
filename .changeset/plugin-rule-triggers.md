---
"tingbok": minor
---

Added that plugins can offer more things for the rules of a meeting type to wait for, with settings of their own. A rule that waits for one of them runs each time it happens.

Changed how the rule editor shows rules whose plugin is switched off: they stay, are marked as inactive and run once the plugin is back on.

Fixed that a rule whose plugin is no longer installed could not be removed, and that changing a rule's action kept the settings of the old one. What one plugin tells another, such as a finished vote, now arrives within seconds instead of up to a minute.

For plugin authors: declare `ruleTriggers` in the manifest and report each occasion with `ctx.rules.fire`.
