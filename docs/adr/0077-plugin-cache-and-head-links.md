# ADR 0077: A cache for plugins, and links in the page head

- Status: accepted
- Date: 2026-12-25

## Context

The first official plugin, `tingbok:feeds`, serves public feeds that feed readers poll all day. A feed costs several reads per entry: the search-engine decision, the public text, the agenda and the access check. Unpublishing a protocol must remove its entry on every instance soon.

Plugins had no way to cache. A `Map` in a plugin would be state of one process, which no other instance could invalidate, and the project forbids it. Core has what is needed (`cached()` over the bus), but plugins could not reach it.

A feed reader finds a feed through `<link rel="alternate">` in the head of a page. The `seo.head` hook could not express links, and it ran on public protocol pages and public plugin pages only. People paste the address of the site into a feed reader, not that of a protocol.

A feed also needs three facts that plugins could not get: the public protocols in the order of their last publish, the name of the site, and the search-engine decision of a protocol. The last one was declared in the SDK as `ctx.seo.indexing`, but the app never connected it.

## Decision

**`ctx.cache`, over core's bus cache.**

- `cached(key, load, { invalidatedBy, ttl })` returns the cached value or loads it. `invalidate(tx, topic)` drops the values of a topic on every instance when `tx` commits, and does nothing when it is rolled back.
- The host puts the plugin's ID before keys and topics, so plugins cannot read or drop each other's values, nor core's.
- The time to live is a safety net for a lost bus message: 30 seconds unless the plugin says otherwise.
- `invalidate` takes the plugin's own transaction. A change of core reaches a plugin through an `after` hook, which invalidates the topic. Between the commit and the delivery of the event, a cached value is out of date.

**`links` in `SeoHead`**, at most 20: `rel` is `alternate` only, with a media type, an absolute http(s) address and an optional title. Core validates them with the rest of the head and falls back to its own head when something is invalid.

**The `seo.head` hook also runs for the start page and the sign-in page**, with the page kind `app-page`. These pages stay `noindex, nofollow` whatever a hook returns. `seo.indexing` is not asked for them.

**Additive reads:** `publicOnly` and `order: "published"` for `ctx.protocols.find`, `ctx.seo.site()` for the name of the site, and `ctx.seo.indexing` connected to the decision that the page, its downloads and the sitemap use.

Alternatives that were rejected:

- *Building each feed per request*, like `sitemap.xml`: an unpublished entry disappears at once, but every poll costs a few reads per entry.
- *A table of entries in the plugin's schema*: cheap reads, but it needs a backfill, a migration and a reconciliation for every setting that decides what is public.

## Consequences

- An unpublished protocol leaves the feeds when the event is delivered, normally within a second, and after 30 seconds at the latest. HTTP caches may keep a feed for 60 seconds, as they may keep the public page. A cached value must therefore never decide what someone may read. The feeds hold only what was public when they were built.
- Keys must come from a known set. A key made from unchecked input of a request would let a visitor fill the memory.
- The start page and the sign-in page now read the site settings and run the hook on each request. Both are cached or in memory.
- A plugin that handles `seo.head` must expect the page kind `app-page`.
