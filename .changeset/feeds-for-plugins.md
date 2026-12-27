---
"@tingbok/plugin-feeds": minor
---

Added feeds of other plugins: they are offered as Atom and RSS, and feed readers find them on public pages. Plugins can also change or leave out the entries of any feed.

For plugin authors: `registerFeed` adds a feed, `tingbok:feeds/entry` goes around each entry, and `refresh` makes all instances read the feeds again. The guide "Feeds for plugin authors" describes them.
