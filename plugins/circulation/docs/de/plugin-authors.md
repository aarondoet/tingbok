---
title: Umlaufbeschlüsse für Plugin-Autoren
order: 62
audience: developer
---

# Umlaufbeschlüsse für Plugin-Autoren

Dein Plugin kann auf Umlaufbeschlüsse reagieren. Nenne `tingbok:circulation` als optionale Abhängigkeit. Es hat keine Exporte.

## Ereignisse

| Ereignis | Wann |
| --- | --- |
| `tingbok:circulation/resolution.started` | Die Abstimmung über einen Beschluss hat begonnen. |
| `tingbok:circulation/resolution.closed` | Ein Beschluss ist beendet. |

Beide enthalten `resolutionId`, `number` (etwa `R-7`) und `typeId`. `resolution.closed` hat außerdem den `state`: `accepted`, `declined`, `invalid` oder `withdrawn`.

```ts
ctx.hooks.after("tingbok:circulation/resolution.closed", async ({ number, state }) => {
	if (state === "accepted") await remember(number);
});
```

Ereignisse kommen mindestens einmal an. Sie enthalten weder Text noch Stimmen, denn ein Ergebnis ist intern, bis ein Protokoll damit veröffentlicht ist. Ein angenommener oder abgelehnter Beschluss wird auch zu einem Antrag: `builtin:motions` sagt, was jemand davon sehen darf.

## Eigene Entscheidungen

Wenn dein Plugin auf andere Weise Entscheidungen festhält, nimm, was auch dieses Plugin nimmt: Abstimmungen von `tingbok:ballots`, und `judgeVote`, `createOutside` und `recordOutside` von `builtin:motions`.
