---
title: Protokolle schreiben
order: 20
audience: user
---

# Protokolle schreiben

Ein Protokoll ist ein Markdown-Text mit ein paar Ergänzungen: Angaben am Anfang, Tagesordnungspunkte, Blöcke für alles, was Tingbok weiterverfolgt, und Markierungen für interne Teile. Du schreibst es als Text im Quelltext-Editor oder mit Schaltflächen und Formularen im visuellen Editor; beide zeigen denselben Text. Diese Seite erklärt die Teile, der [Spickzettel](cheat-sheet.md) zeigt sie alle auf einer Seite.

## Ein Beispiel

````markdown
---
type: VS
date: 2026-11-14 18:00
title: Vorstandssitzung
location: Raum 2
---

## Begrüßung

Anna eröffnet die Sitzung um 18:05 Uhr.

## Haushalt

```motion
---
status: accepted
votes: 5/1/2
tags: [finanzen]
---
Wir kaufen einen Beamer für höchstens 500 Euro.
```

- [ ] Protokoll an alle schicken {assignees=anna due=2026-11-21}
````

## Angaben am Anfang

Die Zeilen zwischen den beiden `---` sind die Angaben zum Protokoll. Der visuelle Editor zeigt sie als Formular.

| Schlüssel | Bedeutung |
| --- | --- |
| `type` | Das Kürzel der Sitzungsart. Pflicht. |
| `date` | Der Tag (`2026-11-14`) oder Tag und Beginn (`2026-11-14 18:00`). Pflicht. |
| `end` | Das Ende: eine Uhrzeit (`20:00`) oder Tag und Uhrzeit. |
| `title` | Ein eigener Titel. Ohne ihn stehen dort Sitzungsart und Datum. |

Eine Sitzungsart kann mehr verlangen, zum Beispiel einen Ort. Auch Plugins bringen Schlüssel mit, etwa `attendees`. Ein Datum steht immer vollständig da, das Jahr zuerst.

## Tagesordnungspunkte und Text

- Eine Überschrift mit zwei Rauten (`## Haushalt`) ist ein **Tagesordnungspunkt**. Zu ihm gehört alles bis zum nächsten.
- Überschriften mit drei oder vier Rauten sind Unterüberschriften darin.
- Nummeriere die Tagesordnungspunkte nicht; die Nummern kommen beim Anzeigen dazu.
- Absätze, Listen, Tabellen, Zitate, Links und **fetter** oder *kursiver* Text funktionieren wie in jedem Markdown-Text.

## Blöcke

Ein Block ist für etwas mit eigenen Feldern da, zum Beispiel einen Antrag, eine längere Aufgabe oder die nächste Sitzung. Er beginnt mit drei Backticks und seinem Namen und endet mit drei Backticks. Die Felder stehen zwischen zwei Zeilen mit `---`, darunter folgt der Text, wie im Beispiel oben. Welche Blöcke es gibt, hängt von den Plugins ab; siehe [Spickzettel](cheat-sheet.md#blöcke).

## Aufgaben in einer Zeile

Eine Aufgabenzeile ist eine Aufgabe. Das Zeichen in den eckigen Klammern ist ihr Status, die geschweiften Klammern am Ende enthalten die übrigen Angaben:

```markdown
- [ ] Protokoll verschicken {assignees=anna,ben due=2026-12-05}
- [?] Angebot für den Drucker {waiting="Antwort des Händlers"}
- [x] Raum buchen
```

Setze einen Wert mit Leerzeichen in Anführungszeichen. Die Status stehen im [Spickzettel](cheat-sheet.md#status-von-aufgaben). Wo das Protokoll gelesen wird, beginnt eine Aufgabe mit ihrem Status in Worten.

## Namen, Schlagwörter und Verweise

| Du schreibst | Es bedeutet |
| --- | --- |
| `@anna` | Eine Person oder Personengruppe, über ihr Handle. |
| `#finanzen` | Ein Schlagwort. In einem Block gehört es zu den Schlagwörtern des Blocks. |
| `[[T-17]]` | Ein Verweis auf eine Aufgabe, einen Antrag oder eine Sitzung, ohne etwas daran zu ändern. In der App wird daraus bei einer Aufgabe oder einem Antrag ein Link. |

## Nummern und spätere Protokolle

Aufgaben, Anträge und Sitzungen bekommen beim Kompilieren eine Nummer, zum Beispiel `T-17`. Tippt gerade jemand, wartet das Kompilieren auf eine kurze Pause, höchstens 15 Sekunden. Eine neue Nummer tippst du nie selbst. Um etwas in einem späteren Protokoll weiterzuführen, schreibst du dort die Nummer noch einmal und nur das, was sich geändert hat: `- [x] {#T-17}` markiert die Aufgabe dort als erledigt, alles andere bleibt, wie es war.

## Kurzschreibweise

Die Kurzschreibweise macht aus einer Zeile einen ganzen Block. Tippe die Zeile und drücke an ihrem Ende Tab:

```text
todo Protokoll verschicken @anna due:fri #vorstand
motion accepted 5/1/2 #finanzen: Wir kaufen einen Beamer
```

- Das erste Wort ist der Name des Blocks. `@name`, `#schlagwort` und `schlüssel:wert` füllen seine Felder, und alles nach Doppelpunkt und Leerzeichen ist der Text.
- Ein Datum darf hier relativ sein: `due:fri` ist der nächste Freitag, `due:+1w` in einer Woche. Im Protokoll steht dann das echte Datum.
- Eine graue Vorschau zeigt, was Tab schreiben wird. Passt die Zeile nicht, bleibt sie stehen, und der Editor sagt, warum.
- Rückgängig bringt die Zeile in einem Schritt zurück.

Im visuellen Editor kannst du auch in einer leeren Zeile `/` tippen und einen Block auswählen.

## Bilder und Anhänge

Dateien hängst du im Bereich **Anhänge** an das Protokoll an. Ein angehängtes Bild zeigst du im Text über seinen Namen, mit einer Beschreibung für alle, die es nicht sehen können: `![Plan des Saals](saal.png)`. Du kannst ein Bild auch in den Text einfügen oder hineinziehen. Bilder von anderen Websites werden nicht geladen.

Ein Anhang ist **öffentlich** oder **intern**. Einen internen können nur Leserinnen und Leser der internen Teile herunterladen, und eingefügte Bilder sind zunächst intern. Ein Bild im öffentlichen Text braucht einen öffentlichen Anhang.

## Interne Teile

Markiere als intern, was in einem kleineren Kreis bleiben soll. Dafür gibt es drei Wege:

````markdown
## Gehaltsrunde {internal title="Personalangelegenheit"}

- Max wegen der Beschwerde anrufen {internal title="Beschwerde"}

```internal
---
title: Vertragsverhandlung
---
Beliebiger Text, Listen und Aufgaben.
```
````

- An einer **Überschrift** ist der ganze Tagesordnungspunkt oder Unterpunkt intern, mit allem darunter.
- An einem **Listenpunkt oder einer Aufgabenzeile** ist der Punkt intern, mit allem, was darunter eingerückt ist.
- Ein **interner Block** macht ein beliebiges Stück Text intern.

Den `title` sehen alle an seiner Stelle. **Eine Überschrift ohne `title` zeigt allen ihren eigenen Text**; gib ihr also einen Titel, wenn die Überschrift zu viel verrät. Der visuelle Editor hat dafür die Schaltfläche **Intern** und zeigt den öffentlichen Titel an.

Anträge, Sitzungen und Kalenderblöcke dürfen nicht in einem internen Teil stehen, weil sie auch anderswo erscheinen. Aufgaben dürfen es.

## Wer was sieht

| Zugriff auf die Sitzungsart | Sieht |
| --- | --- |
| Öffentlich | Die öffentliche Fassung. Interne Teile sind Platzhalter mit ihrem öffentlichen Titel. |
| Intern | Alles, auch den Verlauf, die Autorschaft und die internen Anhänge. |
| Redaktion | Dasselbe, und darf bearbeiten. |

„Öffentlich“ heißt: alle, die das Protokoll lesen dürfen. Nur wenn die Sitzungsart das Lesen ohne Anmeldung erlaubt, ist das die ganze Welt, und auch dann erst nach der Veröffentlichung.

Prüfe das Ergebnis im Editor mit **Öffentliche Fassung anzeigen**. Der Platzhalter verrät nicht, wie lang der verborgene Teil ist.

**Eine Ausnahme: Aufgaben.** Wem eine Aufgabe zugewiesen ist, bekommt ihren Text in Erinnerungsmails und Kalenderterminen, auch wenn sie in einem internen Teil steht und auch ohne Zugriff auf das Protokoll. Bedenke das, bevor du eine interne Aufgabe zuweist.
