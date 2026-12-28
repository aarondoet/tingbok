---
title: Feeds
order: 10
audience: user
---

# Feeds

The **Feeds** plugin offers the newly published public protocols as Atom and RSS feeds. Anyone can subscribe to them in a feed reader and learns about a new protocol without visiting the site.

## Subscribing

Paste the address of the site into your feed reader: most readers find the feed by themselves. This works with the start page, the sign-in page and every public protocol. On a protocol you can choose between the feed of the whole site and the feed of its meeting type.

If your reader asks for the address of the feed, use one of these after the address of the site:

| Feed | Address |
| --- | --- |
| Whole site | `/api/v1/plugins/tingbok/feeds/atom.xml` |
| One meeting type | `/api/v1/plugins/tingbok/feeds/types/<short name>/atom.xml` |

`<short name>` is the short name of the meeting type, as in the addresses of its public protocols (`/p/<short name>/…`). With `rss.xml` instead of `atom.xml` you get the same feed as RSS 2.0. Choose Atom when your reader knows both.

Other plugins can offer feeds of their own. Your reader finds them in the same way.

## What a feed contains

A feed lists the protocols that were published last, the newest first. Each entry has the title of the protocol, the date of the meeting and the titles of its agenda items, and links to the public page. Internal agenda items appear with their public title. The text of the protocol, internal parts and attachments are never in a feed.

A protocol is listed when both are true:

- it is published, and its meeting type allows reading without signing in;
- search engines may list it. A protocol that is hidden from search engines, by its own setting, by its meeting type or for the whole site, is not in the feeds either.

When a protocol is unpublished, its entry disappears from the feed. Published again, it returns at the top, and readers show it as an updated entry, not as a second one. A feed reader may keep what it has already fetched.

A change reaches the feeds within a few seconds. Feed readers and caches in between may hold a feed for up to a minute, and readers ask for news at their own pace.

## For administrators

The settings are on the plugin's page in the administration:

- **Language of the feeds:** the language of the generated text, `en` or `de`: the name of the feed, dates, and the titles of protocols that have none of their own. A feed is the same for everyone, so it does not follow the reader's language.
- **Entries per feed:** how many protocols a feed lists at most, from 1 to 200. The default is 50.

The name of a feed starts with the name of the site, which you set under **Administration > Search engines and sharing**.

If the instance setting `SEO_NOINDEX` hides the whole site from search engines, the feeds are empty, except for protocols and meeting types that are explicitly allowed to be listed.
