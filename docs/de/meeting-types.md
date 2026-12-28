---
title: Sitzungsarten
order: 10
audience: admin
---

# Sitzungsarten

Eine Sitzungsart beschreibt, wie ein Gremium tagt: wer seine Protokolle lesen und schreiben darf, wie die Tagesordnung aussieht und wann die Sitzungen stattfinden. Jedes Protokoll gehört zu einer Sitzungsart. Du findest sie unter **Sitzungsarten**.

## Wer was ändern darf

Administratorinnen und Administratoren legen Sitzungsarten an, löschen sie und pflegen ihre Zugriffslisten. Wer für eine Sitzungsart den Zugriff **Verwalten** hat, kann alle ihre übrigen Einstellungen ändern.

## Eine Sitzungsart anlegen

Wähle **Neue Sitzungsart** und gib zwei Namen ein:

- Der **Name** erscheint überall, zum Beispiel „Vorstandssitzung“.
- Das **Kürzel** hat bis zu 16 Buchstaben, Ziffern und Bindestriche, zum Beispiel `VS`. Es steht in jedem Protokoll als `type:` und am Anfang seiner Adresse.

Alles andere folgt auf der Einstellungsseite. Lege zuerst die Zugriffslisten fest: Bis dahin können nur Administratorinnen und Administratoren Protokolle dieser Art schreiben.

## Zugriff

Es gibt vier Listen mit Gruppen. Die Gruppen kommen aus der Anmeldung deiner Organisation und werden genau verglichen, auch Groß- und Kleinschreibung.

| Liste | Ihre Gruppen dürfen |
| --- | --- |
| Öffentlich | veröffentlichte Protokolle und die öffentliche Fassung lesen |
| Intern | zusätzlich interne Teile, den Verlauf und interne Anhänge lesen |
| Redaktion | zusätzlich Protokolle anlegen, bearbeiten und veröffentlichen |
| Verwalten | zusätzlich die Sitzungsart ändern, Veröffentlichungen zurücknehmen, Protokolle löschen und eine gesperrte Tagesordnung ändern |

Jede Stufe enthält die darüber. **Eine leere öffentliche Liste bedeutet, dass alle Angemeldeten die öffentliche Fassung lesen dürfen.** Administratorinnen und Administratoren dürfen immer alles.

**Ohne Anmeldung lesen** ist ein eigener Schalter. Damit bekommen die veröffentlichten Protokolle öffentliche Seiten, die jeder öffnen kann, immer in der öffentlichen Fassung.

Eine geänderte Liste gilt sofort, auch für alle, die gerade ein Protokoll offen haben. Das Gesamtbild zeigt [Berechtigungen](permissions.md).

## Tagesordnung

Die Tagesordnung hat einen Anfang und ein Ende, etwa „Begrüßung“ und „Verschiedenes“. Ein neues Protokoll beginnt mit beidem, seine eigenen Punkte kommen dazwischen. Ein Punkt kann auch Text mitbringen. Änderungen gelten nur für neue Protokolle.

## Felder

Felder sind die Angaben, die am Anfang der Protokolle dieser Art stehen, zum Beispiel ein Ort. Jedes hat einen Schlüssel, eine Beschriftung in jeder Sprache und eine Art (Text, Zahl, Datum, Person, Auswahl und so weiter) und kann Pflicht sein. Ein leeres Pflichtfeld verhindert die Veröffentlichung. Neue Sitzungsarten haben anfangs einen Ort und eine Autorin oder einen Autor.

## Wiederholung

Tagt das Gremium regelmäßig, richte die Wiederholung ein: wöchentlich oder monatlich, in welchem Abstand, an welchen Tagen und bis wann. Die Seite zeigt die ersten Termine. Mit dem Plugin Sitzungen entstehen die geplanten Protokolle einige Zeit im Voraus, standardmäßig 14 Tage.

Üblicher Beginn und übliche Dauer sind die Vorgaben für neue Protokolle. Alle Uhrzeiten gelten in der Zeitzone der Instanz.

## Regeln

Eine Regel tut für jedes Protokoll einmal etwas zu einem festen Zeitpunkt: vor oder nach dem Beginn, bei der Anlage, nach der Veröffentlichung oder nachdem die Tagesordnung gesperrt wurde. Tingbok selbst kann die **Tagesordnung sperren**. Plugins bringen weitere Aktionen mit; das Mail-Plugin verschickt zum Beispiel Einladungen. Sie können auch ergänzen, worauf eine Regel wartet. Eine solche Regel kann für ein Protokoll mehrmals laufen, einmal für jeden Anlass.

Mit der Regel „vor dem Beginn, 2880 Minuten“ wird die Tagesordnung zwei Tage vor der Sitzung gesperrt. Ändert sich das Datum des Protokolls, wandert der Zeitpunkt mit. Eine Regel, die gelaufen ist, läuft für dasselbe Protokoll nicht noch einmal.

Ist der Zeitpunkt einer Regel „vor dem Beginn“ schon vorbei, etwa weil die Sitzung kurzfristig geplant wurde, läuft die Regel sofort, aber nur bis zum Beginn der Sitzung. Eine Regel „nach dem Beginn“ wartet, bis jemand die Sitzung gestartet hat; eine Sitzung, die nie stattfand, löst also nichts aus.

Ist ein Plugin ausgeschaltet, bleiben die Regeln, die es brauchen, und sind als inaktiv gekennzeichnet. Sie laufen, sobald das Plugin wieder eingeschaltet ist. Ist das Plugin nicht mehr installiert, wähle für die Regel etwas anderes oder entferne sie.

## Suchmaschinen und PDF

**Suchmaschinen** legt fest, ob die öffentlichen Seiten dieser Art aufgenommen werden dürfen; siehe [Suchmaschinen und Linkvorschauen](search-engines.md). **PDF-Vorlage** bestimmt das Aussehen der PDFs; siehe [PDF-Vorlagen](publishing.md#pdf-vorlagen).

## Eine Sitzungsart löschen

Löschen lässt sich eine Sitzungsart nur, solange sie keine Protokolle hat. Ihre Einstellungen und Zugriffslisten sind dann weg; das Prüfprotokoll behält, wie sie waren.
