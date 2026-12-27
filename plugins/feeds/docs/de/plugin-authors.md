---
title: Feeds für Plugin-Autoren
order: 60
audience: developer
---

# Feeds für Plugin-Autoren

Dein Plugin kann eigene Feeds anbieten und ändern, was andere enthalten. Gib `tingbok:feeds` als optionale Abhängigkeit an.

Einen Feed kann jeder ohne Anmeldung lesen, und Feedreader behalten, was sie abgerufen haben. Nimm nie etwas auf, das nicht öffentlich ist.

## Ein eigener Feed

Registriere ihn in deinem Setup. Dieses Plugin schreibt ihn als Atom und RSS, speichert ihn zwischen und nennt ihn im Kopf der öffentlichen Seiten, damit Feedreader ihn finden.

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

- Die Adresse ist `/api/v1/plugins/tingbok/feeds/from/<dein Plugin>/<id>/atom.xml`, mit `/` anstelle des `:` in der Id deines Plugins, oder `rss.xml`. `addressOf(id)` gibt beide vollständig zurück, für Links auf deinen eigenen Seiten.
- `load` läuft mit den Rechten eines Besuchers. Wenn du darin `ctx.asSystem` nutzt, stelle selbst sicher, dass jeder Eintrag öffentlich ist. Um wegzulassen, was Suchmaschinen nicht aufnehmen dürfen, frage `ctx.seo.indexing`.
- Ein Eintrag behält seine `id` für immer: Mit einer neuen zeigen Feedreader ihn als ungelesen an. Die neuesten Einträge stehen vorn, nach `publishedAt`; gib eine neue Zeit an, wenn sich so viel geändert hat, dass man ihn wieder lesen soll.
- Aus `summary` wird ein Absatz und aus `items` eine Liste. Beides ist reiner Text. `html` ersetzt sie und kommt unverändert in den Feed.
- `isLinkedOn` wählt die Seiten, die deinen Feed nennen. Ohne tun es alle öffentlichen Seiten. Der Kopf einer Seite hat Platz für 20 Links.
- Solange dein Plugin ausgeschaltet ist, sind seine Feeds unbekannt.

Die Einträge werden bis zu 30 Sekunden zwischengespeichert. Rufe `refresh()` auf, sobald eine Änderung gespeichert ist, dann liest jede Instanz die Feeds sofort neu.

## Einträge ändern oder verbergen

`tingbok:feeds/entry` umgibt jeden Eintrag jedes Feeds:

```ts
ctx.hooks.wrap("tingbok:feeds/entry", async (next, { source, locale }) => {
	const entry = await next();
	if (entry === undefined || source.kind !== "protocol") return entry;
	if (await isUnderEmbargo(source.protocolId)) return undefined;
	return { ...entry, summary: await teaserOf(source.protocolId, locale) };
});
```

- Gib nichts zurück, um einen Eintrag wegzulassen. Der nächste rückt nach.
- `source` sagt, worum es geht: um ein Protokoll oder einen Eintrag aus dem Feed eines Plugins. Die Id und die Zeit eines Eintrags lassen sich nicht ändern.
- Ein Eintrag, dessen Handler fehlschlägt, wird ebenfalls weggelassen, und das Log nennt den Grund. Er braucht einen Titel und eine http(s)-Adresse.
- Dein Handler läuft auf Systemebene und kann daher mehr lesen als ein Besucher. Was du zurückgibst, ist öffentlich.
- Wenn sich deine Antwort ändert, rufe `refresh()` auf.
