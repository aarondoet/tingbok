---
"tingbok": minor
---

Added search engine and sharing support for public pages. Every public protocol page now carries a title, description, canonical address, link preview (Open Graph) and structured data, built only from public information. Each protocol has a "Search engines" setting (like the meeting type, allow or hide), a meeting type has the same setting, and the publish dialog shows what applies. Private pages are always hidden from search engines. Tingbok serves `/robots.txt` and a `/sitemap.xml` that lists only the published protocols search engines may index. Administrators get a new page "Search engines and sharing" to set the site name, a description in English and German, a share image and a favicon.

Upgrade: set `SEO_NOINDEX=true` to hide public pages from search engines by default until a meeting type or a protocol allows indexing; without it, public pages are indexable.
