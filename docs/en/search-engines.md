---
title: Search engines and link previews
order: 30
audience: admin
---

# Search engines and link previews

Only public pages can be reached from outside: the published protocols of meeting types that allow reading without signing in, and the public pages of plugins. Everything else, this documentation included, always asks search engines to stay away.

## Who may be listed

Three settings decide whether search engines may list a public page. The most specific one that is set wins:

| Setting | Where | Who may change it |
| --- | --- | --- |
| This protocol | **Search engines** on the protocol's page, also after publishing | Editorial |
| The meeting type | **Search engines** in its settings | Manage |
| The instance | `SEO_NOINDEX` in the configuration | The operator |

**Like the meeting type** and **Like the instance** pass the question on. If nothing is set anywhere, public pages may be listed. The page always shows what applies and why, and the publish dialog says it too.

## What hiding does

A hidden page tells search engines not to list it and not to follow its links. The same goes for its PDF and its public attachments, and it is left out of the sitemap. The change applies at once.

Hiding is a request, not a lock. The large search engines respect it, but anyone who has the address can still open the page. To keep a protocol among the people who are signed in, switch off reading without signing in for its meeting type.

`robots.txt` still allows hidden pages. That is intended: a search engine has to open a page to see that it should not list it.

## Removing a page from a search engine

A page that is already listed disappears when the search engine next visits it, which can take days or weeks. To speed it up:

1. Set the protocol to **Hide from search engines**, or unpublish it.
2. Ask the search engine to look again. Google has a [form for outdated content](https://search.google.com/search-console/remove-outdated-content), which anyone can use. Whoever runs the website can do more in Google Search Console and in Bing Webmaster Tools.

Copies that others have made, such as web archives, have to be removed there.

## Link previews

When someone shares the link to a public protocol in a chat, the preview shows its title, date, meeting type and the titles of its agenda items, with internal items under their public title. It never shows text from the protocol. Hidden pages have this preview too.

A link to a page that needs a sign-in only shows the name of the site, never anything about the protocol.

## Name, image and icon of the site

Administrators set them under **Administration > Search engines and sharing**: the name of the site, a description, the image for link previews (PNG or JPEG, best 1200×630 pixels) and the icon for the browser tab. The page also shows what the instance setting currently is and what `robots.txt` says.
