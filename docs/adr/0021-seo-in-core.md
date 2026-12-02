# ADR 0021: Search-engine and sharing metadata are a core feature

- Status: accepted
- Date: 2026-12-02

## Context

Published minutes should be findable and shareable even with every plugin disabled. Some minutes contain sensitive content and must be hidden from search engines, and that switch must not depend on a plugin or on the frozen protocol text.

## Decision

The server builds every page's head (meta tags, Open Graph, JSON-LD) from public-safe data only, never from body text or internal parts. Indexing resolves protocol setting → meeting type setting → instance default (`SEO_NOINDEX`); the most specific explicit value (`index` or `noindex`) wins, and plugins may override the result. `noindex` also covers the protocol's PDF and public attachments (`X-Robots-Tag`) and removes it from `sitemap.xml`. Private responses are always `noindex, nofollow`. `robots.txt` and the sitemap are generated. Plugins extend through the `seo.head` and `seo.robots-txt` wrap hooks, the `seo.indexing` resolve hook and sitemap sources.

## Consequences

- Public pages carry correct metadata without plugins.
- Editorial users can hide a protocol from search engines at any time, including after publishing, without changing its text.
- The confidentiality suite also checks page metadata, JSON-LD and the sitemap.
