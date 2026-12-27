---
title: Search
order: 10
audience: user
---

# Search

The **Search** plugin finds protocols, attachments, todos, motions and people in one search. It is enabled on the first start. The other plugins work the same way without it; without it nothing is indexed and the search pages are not offered.

## Searching

Type words into the search field in the navigation, or open **Search** and use the form there. Results show the kind (protocol, attachment, todo, motion, person, group), the title, a snippet with the matching words marked, the date and badges such as "Draft" or "Archived".

The search understands a few operators:

- `"budget plan"` finds the exact phrase.
- `garden or shed` finds either word.
- `shed -paint` leaves out results with `paint`.

Without words you can still search with a filter, for example every todo that is still open. Results come in pages of 20.

## Filters

Choose one or more kinds, a meeting type, and a date range. When exactly one kind is selected, the filters of that kind appear too, such as the status of a todo or the outcome of a motion. The counts next to the kinds show how many results each kind has for the current search.

## What a reader finds

Search only ever shows what you may read:

- Protocols, attachments and their internal parts are found only by readers who may read the internal parts of the meeting type. A reader without that access never sees internal text, its snippets or its counts.
- Todos and motions follow the same rule: a todo that only occurs in an internal part is found by readers of internal parts only.
- People and groups are found by every signed-in user, by display name and handle. Their email addresses and notes are never indexed. A person's card is linked only to users who may manage people.
- A result is a link only when you may open its page.

## Anonymous search

When anonymous search is on, visitors of the public pages can search the published protocols of meeting types that allow anonymous reading. The search field appears in the public header in that case. Only the text, the meeting type and the date can be used there, and the results link to the public pages. The public search page is not indexed by search engines. The searches per minute of a visitor are counted by the address they come from.

## For administrators

The **Search** section of the plugin settings shows how many entries each kind has and when the index was last rebuilt. **Rebuild index** rebuilds the whole index in the background; the counts update when it has finished. Searches keep working during a rebuild.

Attachments are found by their name. When another plugin reads the text of some files, such as PDFs, they are found by it too, for everyone who may download the file. The section then shows how many attachments were read and how many failed; a rebuild tries those again. The settings limit the size of a file (25 MB) and the time to read it (60 seconds). When that plugin is switched off, its files are found by their name only.

Everyone who manages a meeting type can choose its **language** in the **Search** section of the meeting type's page; without a choice, the default language of the instance applies. Changing it changes how its texts are stemmed (German or English word forms). The entries are rewritten in the background, so the new language applies to all results shortly after the change.
