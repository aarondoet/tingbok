---
title: Anträge
order: 10
audience: user
---

# Anträge

Das Plugin **Anträge** hält Anträge und Beschlüsse mit ihren Abstimmungen fest und verfolgt sie über mehrere Sitzungen. Es ist wie die anderen eingebauten Plugins vom ersten Start an aktiv und funktioniert allein. Mit dem Plugin **Personen** wählst du Antragstellende als Personen aus, mit **Anwesenheit** können Regeln die anwesenden Mitglieder zählen, mit **Drucker** lässt sich ein Beschlussblatt drucken.

## Einen Antrag schreiben

Ein Antrag ist ein **motion**-Block: oben seine Einstellungen, darunter sein Text. `decision` ist ein anderer Name für denselben Block.

````markdown
```motion
---
proposers: [anna, ben]
votes: 5/1/2
status: accepted
---
Wir kaufen einen neuen Schuppen.
```
````

| Einstellung | Bedeutung |
| --- | --- |
| `status` | `accepted` (angenommen) oder `declined` (abgelehnt). Solange der Antrag offen ist, weglassen. |
| `votes` | Dafür, dagegen und Enthaltungen: `5/1/2`, oder Namen je Wahl: `{for: [anna], against: [ben]}`. |
| `category` | Die Abstimmungsart, nach der die Stimmen bewertet werden. |
| `proposers` | Wer den Antrag gestellt hat: Kürzel oder Namen. |
| `tags` | Schlagwörter; `#tag` im Text wirkt genauso. |

Im Editor schreibt `motion @anna 5/1/2 accepted` den Block für dich.

Seine Nummer (`M-1`, `M-2`, …) bekommt ein Antrag, sobald das Protokoll gespeichert wird. Wiederhole die Nummer in einem späteren Protokoll, um den Antrag fortzuführen; was du weglässt, wird übernommen. Mit `[[M-1]]` verweist du auf ihn. Eine Nummer, die noch keinem Antrag gegeben wurde, selbst zu tippen, ist ein Fehler: Er blockiert die Veröffentlichung und legt keinen Antrag an. Anträge sind immer öffentlich und können nicht in einem internen Teil stehen.

Unter einem Antrag in der Vorschau des Editors änderst du mit **Abstimmung eintragen** Stimmen, Status und Antragstellende.

## Abstimmungsarten

Die Administration legt die Abstimmungsarten auf der Seite **Plugins** unter *Abstimmungsarten* fest. Eine Abstimmungsart bestimmt:

- wie groß der Anteil der Ja-Stimmen sein muss und wovon: von den abgegebenen Stimmen, den anwesenden oder allen Mitgliedern,
- ob der Anteil *erreicht* oder *überschritten* werden muss (eine einfache Mehrheit ist mehr als die Hälfte, ein Patt ist also nicht angenommen),
- ob Enthaltungen als Nein zählen,
- wahlweise, wie viele Enthaltungen höchstens erlaubt sind und wie viele Mitglieder anwesend sein müssen,
- ob das Ergebnis automatisch ins Protokoll geschrieben wird.

Gäste stimmen nicht ab und werden nicht mitgezählt.

Ein Antrag mit Stimmen und Abstimmungsart, aber ohne Status, zeigt das **vorgeschlagene Ergebnis**; **Übernehmen** schreibt es. Eine Abstimmungsart mit automatischem Ergebnis schreibt es beim Speichern des Protokolls.

Jede Sitzungsart hat auf ihrer Seite eigene Einstellungen für Anträge: die **Standard-Abstimmungsart** für Anträge ohne eigene Angabe, ob der Mehrheitsplatzhalter erlaubt ist und, mit Personen, die Gruppe, deren Mitglieder Anträge stellen dürfen. Eine Abstimmungsart, die Standard einer Sitzungsart ist, lässt sich nicht entfernen.

„Alle Mitglieder“ zählt die Mitglieder der Gruppe der erwarteten Mitglieder der Sitzungsart (siehe Anwesenheit).

### Der Mehrheitsplatzhalter M

Ist die Mehrheit offensichtlich, schreibe `M` statt der Zahl der Ja-Stimmen: `M/0/1`. Das bedeutet „die nötige Mehrheit wurde erreicht“. Es ist nur erlaubt, wenn Abstimmungsart und Sitzungsart es beide zulassen.

## Anträge finden

**Anträge** in der Navigation listet alle Anträge, die du sehen darfst. Filtere nach Sitzungsart, Status (auch offen), Abstimmungsart und Antragstellenden. Die Seite eines Antrags zeigt jedes Protokoll, in dem er vorkommt, mit dem Stand und den Stimmen dort.

Ein Antrag gehört zu der Sitzungsart, in deren Protokoll er zuerst stand, auch wenn eine andere ihn fortführt.

## Beschlussblätter

Beim Veröffentlichen eines Protokolls wird für jeden entschiedenen Antrag ein Beschlussblatt als PDF gespeichert, sofern die Administration das nicht abschaltet. Du lädst es auf der Seite des Antrags herunter. Ist ein Drucker eingerichtet, druckt **Beschlussblatt drucken** unter einem Antrag es aus.
