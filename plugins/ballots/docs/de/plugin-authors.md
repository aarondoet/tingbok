---
title: Abstimmungen für Plugin-Autoren
order: 60
audience: developer
---

# Abstimmungen für Plugin-Autoren

Dein Plugin kann eigene Abstimmungen abhalten, namentlich oder geheim, worüber es will: eine Umfrage, einen Umlaufbeschluss, eine Wahl. Dieses Plugin verwaltet die Stimmberechtigten, die Stimmen und das Geheimnis; deines entscheidet, worum es geht, wer abstimmen darf und was das Ergebnis bedeutet. Gib `tingbok:ballots` als Abhängigkeit an.

Die Exporte brauchen die Systemebene, weil dieses Plugin nicht wissen kann, wer in deinem was darf. Prüfe das zuerst und rufe sie dann in `ctx.asSystem` auf.

## Eine Abstimmung öffnen

```ts
const ballots = ctx.plugins.get("tingbok:ballots");
const opened = await ctx.asSystem(() =>
	ballots?.open({
		ref: `poll/${poll.id}`,
		question: poll.question,
		options: [
			{ id: "mon", label: "Montag" },
			{ id: "tue", label: "Dienstag" },
		],
		mode: "secret",
		voters: [{ personId, heads: 1, weight: 1, represented: [] }],
		closesAt,
	}),
);
```

- `ref` ist dein eigener Name für den Gegenstand. Zu jedem Gegenstand gibt es höchstens eine offene Abstimmung; eine zweite ergibt `undefined`. Andere Plugins können dieselben Namen verwenden, ohne dir in die Quere zu kommen.
- `options` sind 2 bis 100, jede mit einer Id und einer Bezeichnung. Eine Id hat Buchstaben, Ziffern, `-` und `_`, höchstens 64, und beginnt mit einem Buchstaben oder einer Ziffer. Die Bezeichnung wird so angezeigt, wie du sie angibst, in einer Sprache. Ohne `options` stimmen die Leute mit Ja, Nein oder Enthaltung, in ihrer eigenen Sprache.
- Jeder wählt eine Option für jede seiner Stimmen (`heads`). Wer für zwei andere mit abstimmt, hat drei.
- `mode` ist `named` oder `secret`. Die Gewichte werden nur in einer namentlichen Abstimmung zusammengezählt: In einer geheimen würde ein Gewicht, das nur eine Person hat, sie verraten.
- Mit `changeable: true` dürfen alle ihre Stimme bis zum Ende der Abstimmung ändern. Das geht nur namentlich: In einer geheimen Abstimmung kann niemand die frühere Stimme finden, deshalb wirft `open` dort einen Fehler.
- Mit `closesAt` schließt die Abstimmung von selbst.

Dir wird nichts abgenommen: Welche Option gewinnt und was ein Gleichstand bedeutet, entscheidet dein Plugin. Die Regeln der Abstimmungskategorien gelten nur für Anträge in einem Protokoll.

## Abstimmen lassen

Stelle in einer eigenen Aktion fest, welche Person fragt, nimm das nie aus der Eingabe, und gib der Seite, was `forVoter` liefert. Für alle, die nicht abstimmen dürfen, und nach dem Ende ist es `undefined`.

```ts
const person = await ctx.plugins.get("builtin:people")?.personOfUser(actor.id);
const own = await ctx.asSystem(() => ballots.forVoter({ ballotId, personId: person.personId }));
```

`VoteBox` zeigt es an, fragt vor jeder Stimme nach und erklärt, was schiefging:

```svelte
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";

	const { own, title } = $props();
	const actions = usePluginActions("acme:polls");
	const VoteBox = usePlugin("tingbok:ballots")?.VoteBox;
</script>

{#if VoteBox && own}
	<VoteBox
		ballot={own}
		subject={title}
		vote={(option) => actions.vote({ ballot: own.ballotId, option })}
		collect={(blinded) => actions.papers({ ballot: own.ballotId, blinded })}
	/>
{/if}
```

- Deine Aktion hinter `vote` ruft `vote` auf, für eine namentliche Abstimmung. Die erste Stimme zählt und ist endgültig, außer die Abstimmung ist `changeable`: Dann zählt die letzte, und `forVoter` nennt die aktuelle als `choice`.
- Deine Aktion hinter `collect` ruft `issue` auf, für eine geheime Abstimmung. Das unterschreibt Stimmzettel, ohne sie zu sehen.
- Die Stimmen einer geheimen Abstimmung laufen nicht über dein Plugin: Die Box schickt sie selbst, ohne die Sitzung des Kontos. Versuche nicht, sie aufzuzeichnen, und protokolliere oder zähle die Aufrufe von `collect` nicht mit einer Zeit. Das könnte zeigen, wer wann abgestimmt hat.
- Rufe im Browser `forgetPapers(ballotId)` auf, wenn eine geheime Abstimmung vorbei ist.

`VoteBox` braucht JavaScript, und eine geheime Abstimmung braucht HTTPS.

## Das Ergebnis lesen

- `get(ballotId)` nennt den Stand, die Beteiligung und nach dem Ende das `result`: `counts` mit den Stimmen je Options-Id und in einer namentlichen Abstimmung auch `weights`. Ein Zwischenergebnis bekommt niemand.
- `votesOf(ballotId)` sagt, wer in einer beendeten namentlichen Abstimmung was gewählt hat. Dein Plugin entscheidet, wer das sehen darf.
- `find(ref)` listet alle Abstimmungen deines Plugins zu einem Gegenstand, die neueste zuerst.
- `close(ballotId)` und `cancel(ballotId)` beenden eine Abstimmung. Beim Verwerfen werden ihre Stimmen gelöscht.
- Die Ereignisse `tingbok:ballots/ballot.opened`, `ballot.closed` und `ballot.cancelled` tragen `plugin` und `ref`. Abstimmungen über Anträge tragen stattdessen `protocolId` und `motionId`.

Namentliche Stimmen bleiben gespeichert und stehen im Export einer Person, mit der Bezeichnung der Option. Von einer geheimen Abstimmung bleiben nur die Zahlen.
