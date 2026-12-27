---
title: E-Mail
order: 10
audience: user
---

# E-Mail

Das Plugin **E-Mail** versendet E-Mails. Wenn ein Protokoll veröffentlicht wird, sendet es das gespeicherte PDF dieser Fassung an die Empfänger der Sitzungsart des Protokolls: die öffentliche Fassung an öffentliche Empfänger, die interne Fassung an interne. Administratoren können außerdem eine Testmail senden, und andere Plugins können über eine kleine Programmierschnittstelle Mails versenden.

Für den Versand wird ein Mailserver (SMTP) benötigt oder ein Plugin, das die Mails über einen Dienst versendet. Ohne beides wird nichts gesendet; das Veröffentlichen funktioniert trotzdem.

## Einstellungen

**Globale Einstellungen** (Administratoren):

- **SMTP-Server**: Host, Port (standardmäßig 587), Sicherheit (`starttls`, `tls` oder `none`), Benutzer, Passwort und die Absenderadresse. Das Passwort ist ein Geheimnis: Nach dem Speichern wird es nicht mehr angezeigt; es kann wie die anderen Geheimnisse der Instanz auch als Datei oder als Docker- oder Kubernetes-Secret angegeben werden.
- **Sendungen pro Minute** (standardmäßig 60, höchstens 10 000): die Grenze für alle Mails der Instanz. Mails oberhalb der Grenze warten bis zur nächsten Minute.
- **Protokoll des Versands aufbewahren (Tage)** (standardmäßig 90, höchstens 3 650): ältere Einträge werden einmal täglich entfernt, mit den Dateien, die sie noch halten.

- **Senden über**: erscheint auf der Verwaltungsseite, sobald ein Plugin einen anderen Versandweg anbietet, zum Beispiel den Dienst eines Mailanbieters. Die Auswahl gilt für alle Mails der Instanz. Der Versand weicht nie von selbst auf den SMTP-Server aus: Solange das Plugin ausgeschaltet ist oder seine Einstellungen unvollständig sind, werden wartende Mails erneut versucht und dann als fehlgeschlagen markiert; du kannst sie aus dem Versandprotokoll noch einmal senden.

**Einstellungen eines Sitzungstyps** (alle, die den Typ verwalten), im Abschnitt **E-Mail** auf der Seite des Sitzungstyps:

- **Empfänger**: eine Zeile je Empfänger. Ein Empfänger ist eine E-Mail-Adresse oder ein Handle einer Person oder Personengruppe aus dem Plugin Personen (zum Beispiel `@ada`). Eine Gruppe erhält die Mail über ihre Mitglieder; archivierte Personen werden übersprungen. Jeder Empfänger hat eine Zugriffsstufe: **öffentlich** erhält das öffentliche PDF, **intern** das interne PDF. Ein öffentlicher Empfänger erhält nie das interne PDF. Ein interner Empfänger erhält die internen Teile per E-Mail auch ohne Zugriff auf den Sitzungstyp; prüfe diese Einträge daher sorgfältig. Plugins können weitere Arten von Empfängern ergänzen, zum Beispiel die Inhaber eines Amtes; das Formular fragt dann zuerst nach der **Art des Empfängers**. Ein Eintrag, der weder Adresse noch Handle ist, wird abgelehnt; ein unbekanntes oder archiviertes Handle, jedes Handle, solange das Personen-Plugin ausgeschaltet ist, oder eine Art von Empfängern, deren Plugin ausgeschaltet ist, wird mit einer Warnung gespeichert.
- **Probelauf**: Die Mails werden als *Probelauf* im Protokoll eingetragen, und nichts wird gesendet. So lassen sich die Empfänger vor dem echten Versand prüfen.
- **Vorlagen**: ein Betreff und ein Text für jede Sprache der Instanz. Eine Sitzungsart mit Empfängern braucht eine vollständige Vorlage in einer beliebigen Sprache; die anderen sind optional. Ein Empfänger erhält die Vorlage in seiner Sprache, wenn sie vollständig ist, sonst die englische, sonst die erste vollständige in der Reihenfolge der Sprachkürzel.

Die Vorlagen verwenden die Liquid-Syntax. Die Variablen sind `protocol.id`, `protocol.slug`, `protocol.title`, `protocol.date`, `type.name`, `access` (`public` oder `internal`), `recipient.address` und `recipient.locale`. Zum Beispiel: `Protokoll: {{ protocol.title }}`. Eine Vorlage, die sich nicht rendern lässt, etwa weil ein Tag nicht geschlossen ist oder es einen Filter nicht gibt, wird mit dem Grund am Feld abgelehnt. Eine falsch geschriebene Variable ist kein Fehler: Sie bleibt leer. Vorlagen können keine Dateien einbinden.

## Was gesendet wird

Wenn ein Protokoll veröffentlicht wird, erhält jeder Empfänger seiner Sitzungsart eine Mail. Eine Mail wird je Protokollfassung und Empfänger einmal gesendet: Wird dieselbe Fassung erneut veröffentlicht, wird nichts neu eingereiht. Ein Empfänger, der keine Mail erhalten kann, wird mit dem Grund im Protokoll eingetragen, und ihm wird nichts gesendet:

- die Adresse ist ungültig oder das Handle ist unbekannt;
- die Person oder Personengruppe ist archiviert, oder die Person hat keine E-Mail-Adresse;
- das gespeicherte PDF dieser Fassung fehlt.

Nur ein veröffentlichtes Protokoll wird versendet. Eine Sitzungsart ohne Empfänger löst keinen Versand aus.

## Versandprotokoll und erneuter Versuch

Das **Versandprotokoll** auf der Verwaltungsseite listet die neuesten Mails mit Empfänger, Kopien, Betreff, dem Plugin, das sie gesendet hat, Status, Versuchen und dem letzten Fehler. Die Status sind *Eingereiht*, *Wird gesendet*, *Gesendet*, *Fehlgeschlagen*, *Nicht gesendet* (ein Empfänger, der keine Mail erhalten kann) und *Probelauf*.

Eine fehlgeschlagene Mail wird nach 1, 2, 4 und 8 Minuten erneut versucht: insgesamt fünf Versuche. Nach dem letzten Versuch ist sie *Fehlgeschlagen*. Eine fehlgeschlagene Mail kann im Protokoll mit **Erneut versuchen** wieder gesendet werden, solange ihr Text noch gespeichert ist. Das Protokoll hält Empfänger, Betreff, Status, Versuche, den letzten Fehler und den Schlüssel der Mail. Der Text einer Mail und ihre Anhänge werden nur gespeichert, solange die Mail wartet oder fehlgeschlagen ist; nach dem Versand werden sie entfernt.

**Testmail senden** verschickt eine kurze feste Nachricht an eine Adresse, damit die SMTP-Einstellungen geprüft werden können. Sie erscheint wie jede andere Mail im Protokoll.

## Einladungen und Hinweise zur gesperrten Tagesordnung

Ein Sitzungstyp kann über seine **Regeln** Mails senden (siehe Regeleditor des Sitzungstyps):

- **Einladung senden** schickt die Tagesordnung der Sitzung an ihre Empfänger, wenn die Regel auslöst. Die Tagesordnung ist die *öffentliche* Fassung des Protokolls, sodass kein interner Teil die Instanz verlässt. Jede Einladungsregel hat eigene Empfänger sowie einen eigenen Betreff und Text.
- **Hinweis zur gesperrten Tagesordnung senden** teilt seinen Empfängern mit, dass die Tagesordnung gesperrt ist. Hänge sie an eine Regel mit dem Auslöser **Nachdem die Tagesordnung gesperrt wurde**: Sie wird nach der Sperre gesendet, nach dem Abstand der Regel, falls einer eingestellt ist. Auch sie hat eigene Empfänger und einen eigenen Text.

Beide Regeln verwenden dieselben Einstellungen wie der Versand bei der Veröffentlichung: eine Zeile je Empfänger (eine Adresse, ein Handle oder die Empfänger eines Plugins) sowie einen vollständigen Betreff und Text in mindestens einer Sprache. Die Vorlagen können außerdem `{{ agenda }}` verwenden, den öffentlichen Text der Tagesordnung. Eine Regel mit einer Vorlage, die sich nicht rendern lässt, wird nicht gespeichert. Jede Einladung wird je Regellauf und Empfänger einmal eingereiht; löst eine Regel erneut aus, wird nichts neu eingereiht. Die Mails werden nach dem Speichern des Laufs gesendet.

Im Regeleditor rendert **Vorschau** die Einladung oder den Hinweis für ein Protokoll des Typs in der gewählten Sprache, ohne etwas zu senden. **Test an mich senden** schickt sie an deine eigene Adresse, damit du das Ergebnis prüfen kannst. Beides können alle nutzen, die die Sitzungsart verwalten.

Solange das Kalender-Plugin eingeschaltet ist, enthält eine Einladung eine Kalenderdatei (ICS) mit Datum und Uhrzeit der Sitzung.

## Für andere Plugins

Plugins rufen `sendMail` aus den Exporten von `builtin:mail` auf. Die Funktion nimmt eine Empfängeradresse, einen Betreff, einen Text- oder HTML-Inhalt, optional Kopien (`cc`), eine Adresse für Antworten (`replyTo`) und Anhänge, eine Sprache und einen **Idempotenzschlüssel** von bis zu 200 Zeichen entgegen. Ein bereits benutzter Schlüssel reiht nichts neu ein und liefert die frühere Mail zurück, sodass ein wiederholter Aufruf nie doppelt sendet. Der Aufruf schlägt fehl, solange der Versand nicht eingerichtet ist. Ein Plugin, das auch ohne E-Mail auskommt, fragt vorher `isConfigured`. Das Versandprotokoll nennt das aufrufende Plugin.

`registerTransport` ergänzt einen Versandweg und `registerRecipientType` eine Art von Empfängern. Die Anleitung zur Plugin-Entwicklung zeigt beides.

Das Mail-Plugin deklariert außerdem drei Hook-Punkte. Ihre Nutzdaten enthalten den Kontext der Mail (Art, sendendes Plugin, Protokoll, Sitzungsart, Person). Die Nutzdaten von „sent“ und „failed“ enthalten keine Adresse:

- `builtin:mail/mail.before-queue` (vorher): läuft für jede neue Mail, bevor etwas gespeichert wird. Ein Handler darf `to`, `cc`, `replyTo`, `subject`, `text`, `html` und `attachments` ändern oder die Mail durch Werfen eines `HookAbort` abbrechen. Eine abgebrochene Mail bekommt keine Protokollzeile und keine gespeicherte Datei; ihr Audit-Eintrag `vetoed` nennt den Grund. Eine Mail, die versendet wird, braucht weiterhin E-Mail-Adressen als Empfänger.
- `builtin:mail/mail.sent` (nachher): wird im selben Transaktionsschritt wie der Status „gesendet“ aufgezeichnet, also zugestellt, sobald der Status committet ist, mindestens einmal. Sie enthält Zustellungs-ID, Art und Kontext, aber keine Adresse und keinen Fehlertext.
- `builtin:mail/mail.failed` (nachher): wird für jeden fehlgeschlagenen Versuch aufgezeichnet, mit `final` gesetzt, wenn kein Versuch mehr übrig ist. Gleiche Nutzdaten wie `mail.sent`, plus `final`.

Ein `before-queue`-Handler kann für eine Mail erneut laufen, deren Schlüssel ein gleichzeitiger Aufruf bereits eingereiht hat; er muss deshalb ohne Nebenwirkungen auskommen.
