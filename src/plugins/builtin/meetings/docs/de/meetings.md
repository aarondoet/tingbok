---
title: Sitzungen
order: 10
audience: user
---

# Sitzungen

Das Plugin **Sitzungen** plant die nächste Sitzung einer Sitzungsart aus dem Protokoll, das ihr vorausgeht. Es ist beim ersten Start aktiv, wie die anderen eingebauten Plugins. Es funktioniert auch allein; ist zusätzlich das Plugin **Kalender** aktiv, erscheinen Sitzungen auch in Kalendern.

## Eine Sitzung schreiben

Ein Protokoll kann einen **meeting**-Block enthalten. Sein Vorspann nennt Datum und Uhrzeit und optional einen Titel, einen Ort und eine vorbereitete Tagesordnung. Notizen unter dem Block sind gewöhnlicher Text.

````markdown
```meeting
date: 2027-02-01 19:00
title: Vorstandssitzung
location: Raum 2
agenda:
  - Haushalt
  - Planung
```
````

- **date** ist Pflicht: ein Tag (`2027-02-01`) oder ein Tag mit Uhrzeit (`2027-02-01 19:00`).
- **title**, **location** und **agenda** sind optional.
- Eine Sitzung erhält ihre Nummer (`N-1`, `N-2`, …) beim Kompilieren des Protokolls; beim Schreiben des Blocks ist sie daher noch nicht bekannt.

## Was mit einer Sitzung geschieht

- **Beim Veröffentlichen des Protokolls** wird die Sitzung zu einem **geplanten Protokoll** derselben Sitzungsart, mit Datum, Titel, Ort und Tagesordnung des Blocks. Erneutes Veröffentlichen legt kein zweites an: ein geändertes Datum oder ein geänderter Ort aktualisiert dasselbe geplante Protokoll.
- **Ist die Einstellung „Nächste Sitzung bei jedem Kompilieren eines Entwurfs planen“ des Typs an**, legt auch das Kompilieren eines Entwurfs das geplante Protokoll an oder aktualisiert es. Sie ist standardmäßig aus, daher legt ein Entwurf vor der Veröffentlichung nichts an.
- **Wird ein Sitzungsblock entfernt** und das Protokoll danach neu kompiliert, wird sein geplantes Protokoll gelöscht, solange es noch geplant ist. Ist es bereits begonnen, bleibt es als gewöhnliches Protokoll bestehen und ist nicht mehr mit dem Block verknüpft.
- **Bei einem Sitzungstyp mit Wiederholung** werden die kommenden Termine im Voraus als geplante Protokolle angelegt; die Anzahl der Tage bestimmt die Verwaltung (standardmäßig 14).

## Die Karte „Nächste Sitzung“

Die Seitenleiste eines Protokolls zeigt die Karte **Nächste Sitzung** mit den geplanten Sitzungen aus seinen Sitzungsblöcken. Leser, die die internen Teile des geplanten Protokolls lesen dürfen, erhalten auch einen Link dorthin. Alle anderen sehen nur Datum, Titel und Ort.

## Das Dashboard

Das Dashboard zeigt eine Liste **Nächste Sitzungen**: die geplanten Sitzungen aller Sitzungsarten, die du lesen darfst, die nächste zuerst, mit Titel und Ort. Einen Link zum geplanten Protokoll sehen nur Leser seiner internen Teile; alle anderen sehen nur Datum, Titel und Ort.

## Kalender

Ist das Plugin **Kalender** aktiv, wird jede Sitzung zusätzlich ein Termin in Kalendern:

- **Sitzungen in Kalender übertragen** (je Sitzungstyp, standardmäßig an) schaltet die Termine ein oder aus. Eine geplante Sitzung erscheint als vorläufig, eine begonnene oder veröffentlichte als bestätigt.
- **Kalenderpublikum** (je Sitzungstyp) bestimmt, wer die Termine erhält: alle, die den Typ lesen dürfen (Standard), oder die unter **Kalendergruppen** angegebenen Gruppen. Den gemeinsamen Kalender einer Sitzungsart wählt man in den Kalendereinstellungen.

Ohne das Plugin Kalender haben die Kalendereinstellungen keine Wirkung; Sitzungen funktionieren trotzdem.

## Einstellungen

- **Vorlauf der Wiederholungen (Tage)** (Verwaltung, für die ganze Instanz): wie weit im Voraus die geplanten Protokolle wiederkehrender Typen angelegt werden, 1 bis 366 Tage.
- **Sitzungen in Kalender übertragen**, **Kalenderpublikum**, **Kalendergruppen** und **Nächste Sitzung bei jedem Kompilieren eines Entwurfs planen** (je Sitzungstyp).
