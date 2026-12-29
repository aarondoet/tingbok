---
title: Sitzungen
order: 10
audience: user
---

# Sitzungen

Das Plugin **Sitzungen** plant die nächste Sitzung einer Sitzungsart aus dem Protokoll, das ihr vorausgeht. Es ist beim ersten Start aktiv, wie die anderen eingebauten Plugins. Es funktioniert auch allein; ist zusätzlich das Plugin **Kalender** aktiv, erscheinen Sitzungen auch in Kalendern.

## Eine Sitzung schreiben

Ein Protokoll kann einen **meeting**-Block enthalten. Sein Vorspann nennt Datum und Uhrzeit und optional einen Titel, einen Ort, eine Online-Sitzungs-URL und eine vorbereitete Tagesordnung. Notizen unter dem Block sind gewöhnlicher Text. Die Seite, das PDF und andere Exporte zeigen alles davon.

````markdown
```meeting
date: 2027-02-01 19:00
title: Vorstandssitzung
location: Raum 2
url: https://meet.example.org/vorstand
agenda:
  - Haushalt
  - Planung
```
````

- **date** ist Pflicht: ein Tag (`2027-02-01`) oder ein Tag mit Uhrzeit (`2027-02-01 19:00`).
- **title**, **location**, **url** und **agenda** sind optional.
- **url** ist der Link zu einer Online-Sitzung, bei beliebigem Anbieter (BigBlueButton, Jitsi, Zoom, Teams). Angenommen werden nur `https`-Links ohne Benutzername und Passwort, bis 2000 Zeichen. Dieses Plugin legt keine Räume an; ein anderes Plugin kann das (siehe unten).
- Eine Sitzung erhält ihre Nummer (`N-1`, `N-2`, …) beim Kompilieren des Protokolls; beim Schreiben des Blocks ist sie daher noch nicht bekannt.

## Was mit einer Sitzung geschieht

- **Beim Veröffentlichen des Protokolls** wird die Sitzung zu einem **geplanten Protokoll** derselben Sitzungsart, mit Datum, Titel, Ort und Tagesordnung des Blocks. Erneutes Veröffentlichen legt kein zweites an: ein geändertes Datum oder ein geänderter Ort aktualisiert dasselbe geplante Protokoll.
- **Ist die Einstellung „Nächste Sitzung bei jedem Kompilieren eines Entwurfs planen“ des Typs an**, legt auch das Kompilieren eines Entwurfs das geplante Protokoll an oder aktualisiert es. Sie ist standardmäßig aus, daher legt ein Entwurf vor der Veröffentlichung nichts an.
- **Wird ein Sitzungsblock entfernt** und das Protokoll danach neu kompiliert, wird sein geplantes Protokoll gelöscht, solange es noch geplant ist. Ist es bereits begonnen, bleibt es als gewöhnliches Protokoll bestehen und ist nicht mehr mit dem Block verknüpft.
- **Bei einem Sitzungstyp mit Wiederholung** werden die kommenden Termine im Voraus als geplante Protokolle angelegt; die Anzahl der Tage bestimmt die Verwaltung (standardmäßig 14).

## Die Karte „Nächste Sitzung“

Die Seitenleiste eines Protokolls zeigt die Karte **Nächste Sitzung** mit den geplanten Sitzungen aus seinen Sitzungsblöcken. Leser, die die internen Teile des geplanten Protokolls lesen dürfen, erhalten auch einen Link dorthin. Alle anderen sehen nur Datum, Titel und Ort. Der Link **Online teilnehmen** erscheint zusammen mit dem Link zum geplanten Protokoll, für Leser seiner internen Teile.

## Das Dashboard

Das Dashboard zeigt eine Liste **Nächste Sitzungen**: die geplanten Sitzungen aller Sitzungsarten, die du lesen darfst, die nächste zuerst, mit Titel und Ort. Einen Link zum geplanten Protokoll sehen nur Leser seiner internen Teile; alle anderen sehen nur Datum, Titel und Ort. Der Link **Online teilnehmen** erscheint mit diesem Link, für Leser interner Teile.

## Kalender

Ist das Plugin **Kalender** aktiv, wird jede Sitzung zusätzlich ein Termin in Kalendern:

- **Sitzungen in Kalender übertragen** (je Sitzungstyp, standardmäßig an) schaltet die Termine ein oder aus. Ein Termin trägt den Titel seines Sitzungsblocks, sonst den Namen des Sitzungstyps; wird der Typ umbenannt, folgen die Termine ab heute. Eine geplante Sitzung erscheint als vorläufig, eine begonnene oder veröffentlichte als bestätigt.
- **Kalenderpublikum** (je Sitzungstyp) bestimmt, wer die Termine erhält: alle, die den Typ lesen dürfen (Standard), oder die unter **Kalendergruppen** angegebenen Gruppen. Der Team-Kalender einer Sitzungsart ist ihr **Gemeinsamer Kalender**, der auf derselben Seite unter **Kalender** gewählt wird; er erhält die Sitzungen bei beiden Einstellungen. Ist keine Gruppe angegeben, erhält nur er sie. Ändern sich die Zugriffslisten des Sitzungstyps, folgen die Termine der Sitzungen ab heute: Neue Lesende erhalten sie, und aus den Kalendern von Personen, die den Typ nicht mehr lesen dürfen, werden sie entfernt (oder dort als abgesagt markiert, wenn die Administration das für entfernte Termine gewählt hat). Vergangene Termine bleiben unverändert.
- **Erwartete Mitglieder per E-Mail einladen** (je Sitzungstyp, standardmäßig an) lädt die Mitglieder der erwarteten Gruppe, die im Abschnitt **Anwesenheit** festgelegt ist, zu jeder geplanten Sitzung ein. Jede Person bekommt eine Mail mit Links zum Zusagen, Absagen oder für ein Vielleicht, auch ohne Konto, eine weitere, wenn die Sitzung verschoben wird, und eine, wenn sie abgesagt wird. Die Antworten stehen im Feld Anwesenheit des geplanten Protokolls. Ändert sich die Gruppe, folgen die kommenden Sitzungen. Hat eine Sitzung begonnen, bleibt ihre Liste, wie sie ist. Ohne **Sitzungen in Kalender übertragen** erhalten nur die Eingeladenen den Termin. Schalte dies aus, wenn eine Regel des Typs bereits Einladungen verschickt; sonst bekommen Mitglieder zwei Mails.

Die URL der Online-Sitzung wird als URL des Termins eingetragen, außer bei Terminen, die an alle gehen. Ändert sich die URL einer Sitzung, wird ihr Termin neu geschrieben.

Ändert sich eine dieser Einstellungen oder die Standard-URL des Typs, folgen die Termine seiner Sitzungen ab heute kurz darauf: Sie werden neu geschrieben oder bei Personen entfernt, die sie nicht mehr erhalten sollen. Termine vergangener Sitzungen bleiben, wie sie sind. Ändert sich nur die URL eines anderen Plugins, folgen die Termine bei ihrer nächsten Aktualisierung.

Ohne das Plugin Kalender haben die Kalendereinstellungen keine Wirkung; Sitzungen funktionieren trotzdem.

## Die URL der Online-Sitzung

Eine Sitzung verwendet die **url** ihres Blocks. Ohne eigene URL kann ein Plugin, das Online-Sitzungen betreibt, etwa **Online-Sitzungen**, die URL liefern; sonst verwendet die Sitzung die **Standard-URL der Online-Sitzung** ihres Sitzungstyps (Einstellung je Sitzungstyp, standardmäßig leer). Beides gilt auch für Sitzungen aus einer Wiederholung. Ist das Plugin **E-Mail** aktiv, enthält die ICS-Datei einer Einladung die URL.

Eine URL in einem Block ist Teil des Protokolltexts und dort für alle lesbar, die den Text lesen dürfen. Eine gelieferte URL und die Standard-URL werden nie in den Text geschrieben. Die Karte, die Dashboard-Liste, die Kalendertermine und die Einladungen bieten sie als Link an.

## Das Protokoll genehmigen

Ein veröffentlichtes Protokoll wird meist später genehmigt, in der nächsten Sitzung. Die Genehmigung wird neben dem Protokoll festgehalten; sie ändert den veröffentlichten Text nie.

- **Das Abzeichen** unter dem Titel eines veröffentlichten Protokolls zeigt den Stand allen, die es lesen dürfen, auf der Protokollseite und auf der öffentlichen Seite: *Protokoll noch nicht genehmigt*, *Protokoll genehmigt am* einem Datum, *Protokoll im Umlaufverfahren genehmigt* oder, nach einer Änderung, *…, seitdem aber geändert*. Nennt die Genehmigung das Protokoll der genehmigenden Sitzung, bekommen alle, die dieses Protokoll lesen dürfen, einen Link darauf.
- **Der Bereich „Genehmigung des Protokolls“** unter einem veröffentlichten Protokoll lässt alle, die das Protokoll bearbeiten dürfen, die Genehmigung festlegen. Er braucht JavaScript. Zur Wahl stehen:
  - **In einer Sitzung**: das Datum der Genehmigung (nicht vor der Sitzung selbst) und optional das Protokoll dieser Sitzung, aus den späteren Protokollen derselben Sitzungsart.
  - **Im Umlaufverfahren**: ein optionaler Verweis, etwa das Datum der schriftlichen Abstimmung. Nur Bearbeitende sehen den Verweis; das Abzeichen zeigt ihn nicht.
  - **Durch einen Genehmigungsantrag** (wenn das Plugin **Anträge** aktiv ist): ein Antrag derselben Sitzungsart, gestellt am Tag der Sitzung oder danach. Die Genehmigung folgt dann dem Antrag: Sobald er angenommen ist, gilt das Protokoll als genehmigt, mit dem Datum des Protokolls, das ihn angenommen hat; wird er abgelehnt, wieder offen oder gelöscht, gilt es als nicht genehmigt. Es zählen nur Entscheidungen im öffentlichen Text eines veröffentlichten Protokolls: eine Entscheidung in einem Entwurf zählt, sobald dieses Protokoll veröffentlicht ist. Eine von Hand festgelegte Genehmigung löst die Verbindung zum Antrag.
  - **Nicht genehmigt** hebt die Genehmigung auf.
- **Erneut veröffentlichen.** Beim Zurückziehen der Veröffentlichung bleibt die Genehmigung erhalten. Wird das Protokoll mit anderem öffentlichem Text erneut veröffentlicht, gilt die Genehmigung als „seitdem geändert“, bis sie neu festgelegt wird. Derselbe Text lässt sie unverändert.
- **Webhooks** können `builtin:meetings/protocol.approval-changed` abonnieren. Die Daten enthalten die ID des Protokolls, den Stand (`approved`, `circulation`, `stale` oder `unapproved`) und bei einer Genehmigung in einer Sitzung das Datum und die ID des genehmigenden Protokolls, nie Text. Jede Änderung steht außerdem im Prüfprotokoll.
- **Einwand eines anderen Plugins.** Ein installiertes Plugin kann eine Genehmigung mit einer Begründung ablehnen. Der Bereich zeigt dann die Begründung, statt zu speichern. Wurde ein Genehmigungsantrag angenommen, bleibt das Protokoll ungenehmigt, und der Bereich zeigt die Begründung, bis jemand mit Bearbeitungsrecht die Genehmigung neu festlegt.
- **Ein Tagesordnungspunkt für die Genehmigung**: Trage „Genehmigung des letzten Protokolls“ in die *Tagesordnung vor den eigenen Punkten des Protokolls* der Sitzungsart ein, dann beginnt jedes neue Protokoll der Sitzungsart damit.
- Das bei der Veröffentlichung gespeicherte PDF ändert sich durch eine spätere Genehmigung nicht und trägt daher kein Abzeichen.

## Einstellungen

- **Vorlauf der Wiederholungen (Tage)** (Verwaltung, für die ganze Instanz): wie weit im Voraus die geplanten Protokolle wiederkehrender Typen angelegt werden, 1 bis 366 Tage.
- **Standard-URL der Online-Sitzung**, **Nächste Sitzung bei jedem Kompilieren eines Entwurfs planen**, **Sitzungen in Kalender übertragen**, **Kalenderpublikum**, **Kalendergruppen** und **Erwartete Mitglieder per E-Mail einladen** (je Sitzungstyp): auf der Seite der Sitzungsart unter **Sitzungen**, für alle, die sie verwalten. Sie werden mit der Schaltfläche **Einstellungen speichern** der Seite gespeichert und brauchen JavaScript. Die Kalendereinstellungen erscheinen nur, wenn das Plugin Kalender aktiv ist. Das Feld für die Gruppen schlägt die Gruppen aus den Zugriffslisten der Sitzungsart vor; jede andere Gruppe lässt sich eintippen, genau so, wie die Anmeldung sie nennt.

## Webhooks für Sitzungen

Webhooks können `builtin:meetings/meeting.planned`, `builtin:meetings/meeting.moved` und `builtin:meetings/meeting.cancelled` abonnieren. Sie melden jedes geplante Protokoll, ob ein Sitzungsblock, eine Wiederholung oder eine Person es geplant hat: wenn es angelegt wird, wenn sich Datum, Uhrzeit oder Ort ändern und wenn es vor Beginn der Sitzung gelöscht wird. Die Daten enthalten die IDs des Protokolls und seiner Sitzungsart, das Datum und den Ort, bei einer verschobenen Sitzung auch Datum und Ort davor, nie den Titel oder die URL.

## Im Datenexport

Der Datenexport der Verwaltung enthält die Datenbestände `meetings` (jeder Sitzungsblock mit dem Protokoll, das er geplant hat) und `approvals` (die Genehmigungen von Protokollen). Das Alter einer Sitzung zählt ab ihrem Datum, das einer Genehmigung ab dem Datum ihres Protokolls.
