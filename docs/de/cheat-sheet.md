---
title: Spickzettel
order: 30
audience: user
---

# Spickzettel

Alles, was du in einem Protokoll schreiben kannst, auf einer Seite. Die Blöcke und Status stammen von den Plugins, die hier aktiviert sind. Wie die Teile zusammenspielen, erklärt [Protokolle schreiben](writing-protocols.md).

## Text

| Du schreibst | Du bekommst |
| --- | --- |
| `## Haushalt` | Einen Tagesordnungspunkt |
| `### Einnahmen` | Eine Unterüberschrift |
| `**fett**`, `*kursiv*` | **fett**, *kursiv* |
| `- Punkt`, `1. Punkt` | Eine Liste |
| `> Text` | Ein Zitat |
| `[Text](https://example.org)` | Einen Link |
| `![Beschreibung](plan.png)` | Ein Bild, das am Protokoll hängt |
| `@anna` | Eine Person oder Personengruppe |
| `#finanzen` | Ein Schlagwort |
| `[[T-17]]` | Einen Verweis auf eine Aufgabe, einen Antrag oder eine Sitzung |

## Status von Aufgaben

<!-- generated:task-statuses -->

Die Angaben einer Aufgabenzeile stehen in geschweiften Klammern am Ende: `{assignees=anna,ben due=2026-12-05}`.

## Interne Markierungen

| Du schreibst | Intern ist |
| --- | --- |
| `## Gehälter {internal title="Personal"}` | Der Tagesordnungspunkt mit allem darin |
| `- Max anrufen {internal}` | Der Listenpunkt und was darunter eingerückt ist |
| Einen `internal`-Block | Was im Block steht |

## Blöcke

Jeder Block beginnt mit drei Backticks und seinem Namen und endet mit drei Backticks.

<!-- generated:block-types -->

## Kurzschreibweise

Tippe eine Zeile, die mit dem Namen eines Blocks beginnt, und drücke an ihrem Ende Tab.

| Du schreibst | Das füllt |
| --- | --- |
| `@anna` | Eine Person |
| `#finanzen` | Ein Schlagwort |
| `due:fri`, `due:+1w` | Ein Feld; aus einem relativen Datum wird das echte |
| `waiting:"Antwort des Händlers"` | Ein Feld, dessen Wert Leerzeichen hat |
| `accepted` | Das Feld, das dieses Wort kennt, zum Beispiel den Status |
| `5/1/2` | Die Stimmen eines Antrags |
| `: Text` | Den Text des Blocks: alles nach Doppelpunkt und Leerzeichen |

## Eine Prüfung ignorieren

`<!-- lint-ignore core/image-alt -->` am Ende einer Zeile ignoriert eine Meldung. Alle drei Formen zeigt [Meldungen](diagnostics.md#die-drei-formen).
