---
title: Umfragen für Plugin-Autoren
order: 63
audience: developer
---

# Umfragen für Plugin-Autoren

Dein Plugin kann auf Umfragen reagieren. Nenne `tingbok:polls` als optionale Abhängigkeit. Es hat keine Exporte.

## Ereignisse

| Ereignis | Wann |
| --- | --- |
| `tingbok:polls/poll.started` | Eine Umfrage hat begonnen. |
| `tingbok:polls/poll.ended` | Auf eine Umfrage kann niemand mehr antworten. `byDeadline` ist false, wenn jemand sie beendet hat. |
| `tingbok:polls/poll.decided` | Ein Termin wurde gewählt. `protocolId` nennt das Protokoll, das dafür geplant wurde, falls es eines gibt. |

Alle enthalten `pollId`. Wählt jemand einen Termin in einer noch offenen Umfrage, kommt auch `poll.ended`.

```ts
ctx.hooks.after("tingbok:polls/poll.decided", async ({ protocolId }) => {
	if (protocolId !== undefined) await prepare(protocolId);
});
```

Ereignisse kommen mindestens einmal und in beliebiger Reihenfolge an. Sie enthalten weder Titel noch Antworten, denn die dürfen nur die Personen einer Umfrage sehen.

## Eigene Abstimmungen

Wenn du etwas geheim fragen willst, nimm die Abstimmungen von `tingbok:ballots`, wie dieses Plugin. Als Stimmberechtigte gelten dort beliebige IDs, die du wählst, also können auch Personen außerhalb des Verzeichnisses abstimmen.
