---
title: Umfragen
order: 16
audience: user
---

# Umfragen

Mit dem Plugin **Umfragen** findest du einen Termin, der allen passt, oder stellst eine Frage. Alle antworten mit ihrem Konto oder, wenn sie keines haben, über einen Link. Aus einem gewählten Termin kann eine Sitzung oder ein Kalendereintrag werden. Das Plugin baut auf **Personen** und **Abstimmungen** auf, die aktiviert sein müssen, zusammen mit den Plugins, die die Abstimmungen brauchen.

**Eine Umfrage entscheidet nichts.** Für Entscheidungen gibt es Anträge in einer Sitzung oder Umlaufbeschlüsse.

## Eine Umfrage starten

Du kannst eine Umfrage starten, wenn du die Protokolle mindestens eines Sitzungstyps bearbeiten darfst. Die Umfrage gehört dir: Nur du kannst sie beenden, löschen oder einen Termin festlegen.

1. Öffne **Umfragen** in der Navigation und wähle **Neue Umfrage**.
2. Wähle **Termin finden** oder **Frage stellen** und gib einen Titel ein. Der Text sagt den Gefragten, was sie wissen sollten.
3. Gib mindestens zwei Termine oder Antworten zur Auswahl, höchstens 50. Ein Termin braucht einen Tag und einen Beginn; das Ende ist freiwillig.
4. Wähle aus, wer gefragt wird, siehe [unten](#wer-gefragt-wird).
5. Lege bei Bedarf fest, bis wann man antworten kann.
6. Wähle **Umfrage starten**.

Die Umfrage beginnt sofort, und die Mails gehen hinaus. Text, Termine und Gefragte lassen sich danach nicht mehr ändern. Wenn etwas nicht stimmt, lösche die Umfrage und starte eine neue. Beim Löschen wird niemand benachrichtigt.

### Wer gefragt wird

- **Personen und Gruppen** aus dem Verzeichnis. Du selbst stehst zuerst auch in der Auswahl; nimm dich heraus, wenn du nicht antworten willst. Wer erst später in eine Gruppe kommt, wird nicht gefragt.
- **E-Mail-Adressen** anderer, eine pro Zeile.
- **Alle mit einem Link**, etwa für einen Chat. Du kannst diesen Link auch später erstellen, ersetzen oder abschalten.

An einer Umfrage können bis zu 300 Personen teilnehmen.

Wer ein Konto hat, meldet sich zum Antworten an. Alle anderen bekommen per Mail einen **persönlichen Link**. Er funktioniert ohne Anmeldung, wer ihn hat, kann also im Namen dieser Person antworten.

Der **Link für alle** prüft nichts: Man gibt einen beliebigen Namen ein, und eine Person kann mehrmals antworten. Mit der ersten Antwort bekommt man einen eigenen Link, mit dem man sie ändern kann. Die Seite der Umfrage kennzeichnet diese Antworten, und du kannst sie entfernen. Wer über diesen Link kam, bekommt keine Mails.

## Antworten

Umfragen, die auf deine Antwort warten, sind in der Liste unter **Umfragen** gekennzeichnet. Bei einem Termin antwortest du für jeden Vorschlag mit **Ja**, **Vielleicht** oder **Nein**. Bei einer Frage wählst du eine Antwort, oder mehrere, wenn die Umfrage das erlaubt. Du kannst deine Antwort ändern, solange die Umfrage offen ist, außer in einer anonymen Umfrage.

### Wer die Antworten sieht

| Umfrage | Solange sie offen ist | Wenn sie beendet ist |
| --- | --- | --- |
| **Termin** | Alle Gefragten sehen Namen und Antworten. | Ebenso. |
| **Frage** | Nur wer die Umfrage leitet, sieht Namen und Antworten. | Alle Gefragten sehen die Zahlen und wer was gewählt hat. |
| **Anonyme Frage** | Niemand sieht etwas; wer die Umfrage leitet, nur, wie viele geantwortet haben. | Alle Gefragten sehen die Zahlen. |

Wer die Umfrage leitet, kann abschalten, dass die anderen Namen und Antworten sehen. Dann sieht nur diese Person die Antworten zu Terminen, und von einer Frage sehen die anderen die Zahlen. Zu „alle Gefragten“ gehört auch, wer den Link für alle hat. E-Mail-Adressen sieht nur, wer die Umfrage leitet.

### Anonyme Fragen

In einer anonymen Umfrage haben alle eine Stimme für eine Antwort, und sie ist endgültig. Tingbok speichert nicht, wer was gewählt hat, sondern nur, wer abgestimmt hat. Nimm den Browser, in dem du die Seite zuerst geöffnet hast: Nur dieser kann deine Stimme abgeben. Wenn nur sehr wenige abstimmen oder alle gleich, können schon die Zahlen Stimmen verraten. Was die Geheimhaltung sonst noch begrenzt, erklärt die Anleitung des Plugins **Abstimmungen**.

In einer anonymen Umfrage gibt es keinen Link für alle, weil sonst niemand wüsste, wer schon abgestimmt hat.

## Wenn eine Umfrage endet

Eine Umfrage endet mit ihrer Frist, oder wenn du sie beendest. Ohne Frist läuft sie bis dahin. Wer eingeladen ist und noch nicht geantwortet hat, bekommt am Tag vor der Frist eine Erinnerung, außer die Person hat Erinnerungen abgeschaltet.

### Einen Termin festlegen

Die Seite schlägt den Termin vor, der den meisten passt. Ja und Vielleicht zählen beide; bei Gleichstand geht der mit mehr Ja-Antworten vor. Du kannst jeden Termin wählen, auch bevor die Umfrage beendet ist: Mit der Wahl endet sie. In der Umfrage lässt sich die Wahl nicht mehr ändern. Dann entscheidest du, was aus dem Termin wird:

| Auswahl | Was geschieht |
| --- | --- |
| **Eine Sitzung** | Für den Beginn des Termins wird ein Protokoll geplant. Du brauchst das Recht, Protokolle des Sitzungstyps anzulegen. Die Sitzung lädt die Personen ein, die ihr Sitzungstyp erwartet, wenn das dort eingestellt ist. Alle anderen aus der Umfrage bekommen einige Minuten später eine Mail mit dem Termin. |
| **Ein Kalendereintrag** | Der Eintrag lädt alle aus der Umfrage ein, außer wer über den Link für alle kam. Du brauchst einen Kalender, in dem du Einträge anlegen darfst. |
| **Nur allen mitteilen** | Alle bekommen eine Mail mit dem Termin. |

Die Mail zu einem Termin enthält eine Kalenderdatei, wenn das Plugin **Kalender** aktiviert ist. Die Sitzung oder der Eintrag bleibt, wenn die Umfrage gelöscht wird.

## Mails

Für Mails braucht es das Plugin **E-Mail**. Sie enthalten den Titel, die Frist oder den gewählten Termin und einen Link, aber weder den Text der Umfrage noch Antworten.

| Mail | Wer sie bekommt |
| --- | --- |
| Einladung | Alle Gefragten, wenn die Umfrage startet |
| Erinnerung | Wer noch nicht geantwortet hat, am Tag vor der Frist |
| Termin | Alle Gefragten, sobald ein Termin gewählt ist, außer die Sitzung oder der Kalendereintrag lädt sie ein |
| Ergebnis | Alle Gefragten, wenn eine Frage beendet ist |
| Ende | Wer die Umfrage leitet, wenn die Frist vorbei ist |

Ohne Mail finden Personen mit Konto die Umfrage in ihrer Liste. Für alle anderen erstellst du einen Link für alle und gibst ihn weiter.

## Alte Umfragen löschen

Wer eine Umfrage leitet, kann sie jederzeit löschen. Wird das Konto dieser Person gelöscht, gehen ihre Umfragen mit. Mit dem Plugin **Aufbewahrung** lassen sich beendete Umfragen nach einiger Zeit löschen, samt allen Namen, Adressen und Antworten.
