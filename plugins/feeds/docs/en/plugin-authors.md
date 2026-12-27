---
title: Feeds for plugin authors
order: 60
audience: developer
---

# Feeds for plugin authors

Your plugin can offer feeds of its own and change what others say. Declare `tingbok:feeds` as an optional dependency.

Everybody can read a feed without signing in, and readers keep what they have fetched. Never put anything into one that is not public.

## A feed of your own

Register it in your setup. This plugin writes it as Atom and RSS, caches it and names it in the head of public pages, so that feed readers find it.

```ts
ctx.plugins.extend("tingbok:feeds", (feeds) =>
	feeds.registerFeed({
		id: "open",
		title: (locale) => m.feed_open({}, { locale }),
		description: (locale) => m.feed_open_description({}, { locale }),
		load: async ({ limit, locale }) => {
			const polls = await newestPublicPolls(limit);
			return polls.map((poll) => ({
				id: poll.id,
				title: poll.question,
				url: `${ctx.config.baseUrl}/p/x/acme/polls/${poll.id}`,
				publishedAt: poll.openedAt,
				summary: m.poll_until({ date: poll.closesOn }, { locale }),
			}));
		},
	}),
);
```

- The address is `/api/v1/plugins/tingbok/feeds/from/<your plugin>/<id>/atom.xml`, with `/` in place of the `:` in your plugin's id, or `rss.xml`. `addressOf(id)` returns both in full, for links on your own pages.
- `load` runs with the rights of a visitor. If you use `ctx.asSystem` in it, make sure yourself that every entry is public. To leave out what search engines may not list, ask `ctx.seo.indexing`.
- An entry keeps its `id` for good: readers show an entry with a new one as unread. The newest entries come first, by `publishedAt`; give it a new time when something changed enough to be read again.
- `summary` becomes a paragraph and `items` a list. Both are plain text. `html` replaces them and goes into the feed as it is.
- `isLinkedOn` chooses the pages that name your feed. Without it, all public pages do. The head of a page has room for 20 links.
- While your plugin is off, its feeds are unknown.

The entries are cached for up to 30 seconds. Call `refresh()` once a change is stored, and every instance reads the feeds again at once.

## Changing or hiding entries

`tingbok:feeds/entry` goes around each entry of each feed:

```ts
ctx.hooks.wrap("tingbok:feeds/entry", async (next, { source, locale }) => {
	const entry = await next();
	if (entry === undefined || source.kind !== "protocol") return entry;
	if (await isUnderEmbargo(source.protocolId)) return undefined;
	return { ...entry, summary: await teaserOf(source.protocolId, locale) };
});
```

- Return nothing to leave an entry out. The next one takes its place.
- `source` says what the entry is about: a protocol, or an entry of a plugin's feed. The id and the time of an entry cannot be changed.
- An entry whose handler fails is left out as well, and the log has the reason. It needs a title and an http(s) address.
- Your handler runs at system level, so you can read more than a visitor. What you return is public.
- When your answer changes, call `refresh()`.
