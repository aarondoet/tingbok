---
"tingbok": minor
---

Added `#tag` completion to the source editor: typing `#` offers the tags used in the protocols you may read internally, so an existing tag is found and spelled the same way. Tags are taken from the protocols' text when they are indexed; existing protocols get their tags when the scheduled reindex reaches them, in batches over the first hours after the upgrade.
