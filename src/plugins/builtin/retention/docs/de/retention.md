---
title: Aufbewahrung
order: 10
audience: admin
---

# Aufbewahrung

Das Plugin **Aufbewahrung** löscht alte Daten nach Regeln, die du festlegst. Ohne Regel wird nichts gelöscht. Wie lange etwas aufzubewahren ist, sagt es dir nicht; das hängt vom Recht und von deiner Organisation ab.

Die Seite **Aufbewahrung** in der Navigation ist für Administratoren und alle mit der Berechtigung `builtin:retention.manage`. Sie braucht JavaScript.

Gelöschte Daten kommen nur aus einem Backup zurück. Erstelle vorher einen Datenexport (**Administration > Datenexport**), wenn du eine lesbare Kopie behalten möchtest.

## Regeln

Jede Art von Daten hat eigene Regeln. Eine Regel nennt ein **Alter in Tagen**.

| Daten | Das Alter zählt ab | Was beim Löschen geschieht |
| --- | --- | --- |
| Protokolle | dem Tag der Sitzung | löscht das Protokoll mit Verlauf, Anhängen und gespeicherten PDFs und was darin entstanden ist, etwa Aufgaben |
| Konten | der letzten Aktivität oder, bei einem nie benutzten Konto, der Anlage | löscht das Konto und archiviert die Person; Konten, die noch angemeldet sind, werden übersprungen |
| Übrig gebliebene Dateien | dem Hochladen | löscht Dateien, auf die nichts mehr verweist |
| Personen | der Archivierung; bei einem Gast, der nicht archiviert ist, der Anlage | vergisst die Person: Name, E-Mail und Notiz werden entfernt, die Nummer bleibt |

- **Protokolle** haben eine Regel je Status: geplant, in Bearbeitung, Entwurf oder veröffentlicht. Ein veröffentlichtes Protokoll wird als Ganzes gelöscht; sein Text wird nie geändert. Ein Protokoll, das gerade veröffentlicht wird, wird übersprungen.
- Eine Regel kann für **eine Sitzungsart** gelten. Sie ersetzt dann die Regel für alle übrigen, auch mit **Behalten**.
- **Personen** werden nur vergessen, wenn sie archiviert sind oder Gäste ohne Handle sind und wenn keine anderen Daten sie nennen. Daten eines ausgeschalteten Plugins werden nicht gesehen: Lass die Plugins für Aufgaben, Anträge und Anwesenheit eingeschaltet, solange ihre Daten zählen.
- Wessen Konto gelöscht wurde, bekommt bei der nächsten Anmeldung ein neues.

Daten ohne Regeln stehen weiter unten auf der Seite, mit dem Grund. Aufgaben, Anträge und Anwesenheit zum Beispiel werden mit ihrem Protokoll gelöscht. Auch Plugins aus anderen Quellen erscheinen hier; bietet ein solches Plugin kein Löschen an, sagt die Seite das.

**Regeln speichern** zeigt zuerst, wie viele Einträge heute fällig sind, mit Beispielen. Vor deiner Bestätigung wird nichts gespeichert.

## Markieren, warten, löschen

1. Ein Lauf markiert die fälligen Einträge. Er beginnt täglich um 02:00 Uhr UTC oder mit **Jetzt ausführen**.
2. Ein markierter Eintrag wartet die **Schonfrist** ab, standardmäßig 30 Tage.
3. Der erste Lauf danach prüft den Eintrag noch einmal. Ist er noch fällig, wird er gelöscht. Wenn nicht, verliert er die Markierung.

Die Liste **Markierte und ausgenommene Einträge** zeigt, was wartet und ab wann es gelöscht werden kann. **Ausnehmen** behält einen Eintrag, bis du die Ausnahme aufhebst; dann beginnt seine Schonfrist neu. Sie beginnt auch neu für eine Art von Daten, wenn du deren Regeln speicherst.

Ein installiertes Plugin kann dem Löschen eines Eintrags widersprechen. Der Eintrag bleibt dann markiert, die Liste zeigt den Grund, und jeder Lauf fragt erneut. Soll er dauerhaft bleiben, nimm ihn aus.

Die Liste **Läufe** zeigt, was jeder Lauf getan hat. Ein Eintrag, der sich nicht löschen ließ, bleibt markiert, und der nächste Lauf versucht es wieder.

## Rechtliche Sperren

Eine **rechtliche Sperre** bewahrt ein Protokoll, zum Beispiel während eines Streits. Du wählst das Protokoll nach Sitzungsart und Datum und gibst einen Grund an.

- Niemand kann das Protokoll löschen, weder von Hand noch durch eine Regel.
- Auch seine Aufgaben, Anträge, die Anwesenheit und die Personen darin bleiben.
- Nur wer die Berechtigung `builtin:retention.manage` hat, kann eine Sperre setzen und aufheben.

Ein Plugin kann eigene Sperren setzen; die Liste nennt dann das Plugin statt einer Person. Ein Protokoll bleibt, bis jede Sperre darauf aufgehoben ist. Du kannst auch die Sperre eines Plugins aufheben, das Plugin kann sie aber wieder setzen.

Nach dem Aufheben bekommt das Protokoll eine eigene Schonfrist, bevor eine Regel es löschen kann.

Schaltest du das Plugin aus, gelten seine Sperren nicht mehr, und es findet kein Lauf statt. Nach dem Einschalten sind sie wieder da.

## Webhooks

Webhooks können `builtin:retention/records.purged`, `builtin:retention/hold.set` und `builtin:retention/hold.lifted` abonnieren. Die Daten enthalten nur IDs: die Art der Daten und die gelöschten Einträge, oder das Protokoll und das Plugin, dem die Sperre gehört, nie einen Grund oder Titel.

## Was bleibt

- **Das Prüfprotokoll.** Sein Alter legt der Betreiber mit `AUDIT_RETENTION_DAYS` fest. Wird eine Person vergessen, behält es den alten Namen, die E-Mail und die Notiz, bis seine Einträge gelöscht werden.
- **Das Protokoll des Mailversands.** Es hat eine eigene Einstellung im Plugin E-Mail.
- **Druckaufträge.** Das Plugin Drucker behält die Liste seiner Aufträge.
- **Kopien an anderen Orten**: Backups, verschickte Mails, Kalendereinträge, heruntergeladene PDFs und Exporte.

Jede Änderung an einer Regel, Ausnahme oder Sperre und jede Löschung steht im Prüfprotokoll.

## Einstellungen

- **Schonfrist zwischen Markieren und Löschen (Tage)** (`graceDays`, standardmäßig 30). Du findest sie in der Plugin-Verwaltung.
