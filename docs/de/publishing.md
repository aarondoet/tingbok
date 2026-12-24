---
title: Veröffentlichen und PDF
order: 80
audience: user
---

# Veröffentlichen und PDF

Mit der Veröffentlichung wird ein Protokoll endgültig: Sein Text wird eingefroren, sein PDF gespeichert, und wer darauf wartet, erfährt es.

## Vor dem Veröffentlichen

Veröffentlichen lässt sich nur ein **Entwurf**; wähle also zuerst **Entwurf kompilieren** und dann **Veröffentlichen …**. Der Dialog zeigt, worauf es noch ankommt:

- **Probleme, die das Veröffentlichen verhindern.** Fehler musst du beheben oder mit einer Begründung ignorieren, kritische Probleme musst du beheben. Für viele gibt es gleich dort eine Schnellkorrektur, und **Zum Text** führt dich zur Stelle. Warnungen und Hinweise halten nichts auf. Siehe [Meldungen](diagnostics.md).
- **Ignorierte Fehler** mit ihren Begründungen, damit du sie noch einmal prüfen kannst.
- **Die öffentliche Fassung.** Sie sehen alle ohne internen Zugriff. Prüfe sie im Editor mit **Öffentliche Fassung anzeigen**.
- **Suchmaschinen**: ob sie die öffentliche Seite aufnehmen dürfen.

## Was beim Veröffentlichen geschieht

1. Aufgaben, Anträge und Sitzungen werden ein letztes Mal mit dem Text abgeglichen.
2. Die Editoren schließen für alle, und das PDF entsteht. Ein Protokoll mit internen Teilen bekommt zwei: ein öffentliches und ein internes.
3. Text und PDFs werden gespeichert, und das Protokoll ist **veröffentlicht**. Aufgaben und Anträge verlieren ihre Entwurfskennzeichnung.
4. Danach folgt der Rest, je nach Plugins und Einstellungen: Mails an die Empfänger, Kalendertermine, geplante Protokolle für die nächsten Sitzungen, Webhooks.

Entweder wird alles veröffentlicht oder nichts: Scheitert ein Schritt vor dem letzten, ist das Protokoll wieder ein Entwurf, und der Dialog sagt, warum.

## Wer es lesen kann

Ein veröffentlichtes Protokoll können alle lesen, die die Sitzungsart lesen dürfen. Erlaubt die Sitzungsart das Lesen ohne Anmeldung, hat es außerdem eine öffentliche Seite, die jeder mit der Adresse öffnen kann. Sie zeigt immer nur die öffentliche Fassung. Wie sie aus Suchergebnissen herausbleibt, steht unter [Suchmaschinen und Linkvorschauen](search-engines.md).

## Ein veröffentlichtes Protokoll korrigieren

Ein veröffentlichtes Protokoll kann niemand bearbeiten. Wer für die Sitzungsart den Zugriff **Verwalten** hat, kann die Veröffentlichung zurücknehmen: Das Protokoll wird wieder ein Entwurf, und seine gespeicherten PDFs werden entfernt. Veröffentliche es nach der Korrektur erneut. Der Verlauf behält jede veröffentlichte Version. Verschickte Mails lassen sich nicht zurückholen.

## Ein Protokoll löschen

Wer für die Sitzungsart den Zugriff **Verwalten** hat, kann auf der Seite des Protokolls **Protokoll löschen** wählen, in jedem Status außer während der Veröffentlichung. Text, Verlauf, Anhänge und gespeicherte PDFs sind dann endgültig weg, ebenso was in dem Protokoll entstanden ist, etwa Aufgaben. Nur ein Backup bringt sie zurück. Verschickte oder heruntergeladene Kopien bleiben davon unberührt.

Das Plugin **Aufbewahrung** kann alte Protokolle nach Regeln löschen, und eine rechtliche Sperre dort verhindert jede Löschung.

## PDFs

**PDF herunterladen** liefert die öffentliche Fassung, **Internes PDF herunterladen** die interne, wenn du sie lesen darfst. Vor der Veröffentlichung entsteht das PDF aus dem aktuellen Text und trägt seinen Status als Wasserzeichen, zum Beispiel „ENTWURF“. Danach bekommen alle die gespeicherte Datei, die sich nie mehr ändert. Auf der internen Fassung steht, dass sie nicht zur Weitergabe bestimmt ist.

Plugins haben eigene PDFs, zum Beispiel das Beschlussblatt eines Antrags.

Die PDFs sind in Liberation Sans gesetzt, die mit der App ausgeliefert und in jedes PDF eingebettet wird. Ein Administrator kann stattdessen mit `PDF_FONT_PATH` eine Schriftdatei angeben (TrueType, OpenType, WOFF oder WOFF2), zum Beispiel eine mit den Zeichen einer Schrift, die Liberation Sans fehlen. Sie gilt für jede Vorlage; die Instanz liest sie nach einem Neustart beim ersten PDF. Bereits gespeicherte PDFs behalten die Schrift, mit der sie entstanden sind.

## PDF-Vorlagen

Administratorinnen und Administratoren gestalten die PDFs unter **Administration > PDF-Vorlagen**. Eine Vorlage besteht aus vier Texten: der Seite, der Kopf- und der Fußzeile (HTML mit Liquid-Platzhaltern) und einem Stylesheet (CSS). Die Seite listet die Platzhalter auf, und eine Vorschau zeigt beim Tippen ein Beispielprotokoll. Logos und Schriften lädst du als Dateien der Vorlage hoch, denn ein PDF lädt nie etwas aus dem Internet.

- Jedes Speichern ist eine neue Version der Vorlage. Schon gespeicherte PDFs ändern sich nicht.
- **Auf Standard zurücksetzen** holt die eingebauten Texte als neue Version zurück.
- Jede Sitzungsart wählt ihre Vorlage in ihren Einstellungen. Ohne Auswahl gilt die eingebaute.
