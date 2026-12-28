---
title: Chat-Nachrichten für Plugin-Autoren
order: 61
audience: developer
---

# Chat-Nachrichten für Plugin-Autoren

Der Hook-Punkt `tingbok:chat/message.before-queue` gibt jede Nachricht an die anderen Plugins, bevor sie gespeichert wird. Ein Plugin kann ihren Text ändern oder sie zurückhalten. Gib `tingbok:chat` als optionale Abhängigkeit an.

```ts
ctx.hooks.before("tingbok:chat/message.before-queue", ({ occasion, typeId, text }) => {
	if (typeId !== undefined && isMuted(typeId)) {
		throw new HookAbort(m.muted());
	}
	return occasion === "published" ? { text: `${text}\n#minutes` } : undefined;
});
```

- `occasion` ist `published`, `approved`, `motion-decided`, `todo-assigned`, `rule` oder `test`.
- `channelId` und `locale` gehören zum Kanal. Der Hook läuft einmal für jeden Kanal.
- `protocolId` und `typeId` fehlen bei einer Testnachricht.
- Nur ein geänderter `text` wird übernommen. Alle im Kanal lesen ihn: Füge nichts Internes und keine Namen hinzu.
- Eine zurückgehaltene Nachricht steht in der Liste der Administration als zurückgehalten und wird auch später nicht gesendet.
- Der Hook kann für dieselbe Nachricht mehrmals laufen, er darf also nichts zählen oder speichern.
