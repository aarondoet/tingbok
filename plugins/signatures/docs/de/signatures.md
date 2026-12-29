---
title: Unterschriften
order: 17
audience: user
---

# Unterschriften

Mit dem Plugin **Unterschriften** werden veröffentlichte Protokolle in Tingbok unterschrieben, zum Beispiel von der Sitzungsleitung und der Protokollführung. Alle, die ein Protokoll lesen dürfen, sehen, wer es unterschrieben hat, und können ein unterschriebenes PDF herunterladen. Das Plugin baut auf **Personen** auf, das aktiviert sein muss.

Es gibt zwei Stufen, und jede Sitzungsart nutzt eine davon:

- **Einfache elektronische Signaturen** zeigen, wer welche Datei wann unterschrieben hat, so wie euer Tingbok es aufgezeichnet hat.
- **Fortgeschrittene elektronische Signaturen** stecken im PDF selbst, jede mit einem Zertifikat. Jedes PDF-Programm, das Signaturen prüft, erkennt daran, wer unterschrieben hat und ob die Datei verändert wurde, auch ohne euer Tingbok. Der Betrieb muss sie zuerst [einrichten](signature-certificates.md).

**Beides sind keine qualifizierten elektronischen Signaturen**, die das Gesetz einer Unterschrift von Hand gleichstellt. Welche Stufe für eure Protokolle reicht, sagen eure Satzung und das Gesetz.

## Ein Protokoll unterschreiben

Wenn du zur Personengruppe einer Rolle gehörst, bekommst du eine Mail, sobald ein Protokoll unterschrieben werden kann. Du findest es auch unter **Zu unterschreiben** in der Navigation.

1. Öffne das Protokoll. Der Abschnitt **Unterschriften** steht unter dem Text.
2. Lies, was du unterschreibst. Die Links führen zu den veröffentlichten Dateien.
3. Wähle **Erneut anmelden**. Angemeldet zu sein reicht nicht, denn an deinem Rechner könnte jemand anderes sitzen. Das gilt 5 Minuten in diesem Browser.
4. Wenn du für mehrere Rollen unterschreiben kannst, wähle eine. Niemand kann dasselbe Protokoll in zwei Rollen unterschreiben.
5. Wähle **Als … unterschreiben** und bestätige.

Hat ein Protokoll interne Teile, gibt es zwei Dateien: die öffentliche und die vollständige Fassung. Deine Unterschrift gilt für beide, deshalb musst du die internen Teile lesen dürfen.

Bei fortgeschrittenen Signaturen erzeugt dein Browser einen Schlüssel nur für diese Unterschrift und signiert damit beide Dateien. Der Schlüssel verlässt deinen Browser nie und ist danach weg, du musst also nichts einrichten oder aufbewahren. Dafür braucht es eine Adresse, die mit `https://` beginnt. Unterschreibt jemand anderes im selben Moment, versucht es dein Browser von selbst noch einmal.

**Eine Unterschrift lässt sich nicht zurücknehmen.** Wenn das Protokoll falsch ist, muss jemand [die Veröffentlichung zurückziehen](#wenn-eine-veröffentlichung-zurückgezogen-wird). Zum Unterschreiben ist JavaScript nötig, zum Ansehen der Unterschriften nicht.

## Wer unterschrieben hat

Unter dem Titel eines Protokolls steht, wer unterschrieben hat und welche Unterschriften fehlen. Neben dem PDF führt der Link **Unterschriften** zu einer Seite mit den Zeiten und den Prüfsummen der unterschriebenen Dateien. **Das alles sehen alle, die das veröffentlichte Protokoll lesen dürfen**, bei öffentlichen Protokollen also alle.

Eine fehlende Unterschrift blockiert nichts: Das Protokoll bleibt veröffentlicht.

## Das unterschriebene PDF

Sobald für jede Rolle jemand unterschrieben hat, gibt es neben dem PDF ein **Unterschriebenes PDF**. Es hat die Seiten des veröffentlichten PDFs und eine weitere mit Rolle, Name und Zeitpunkt jeder Unterschrift. Das veröffentlichte PDF selbst bleibt, wie es ist. Wer die internen Teile lesen darf, bekommt auch ein unterschriebenes PDF der vollständigen Fassung.

### Ein unterschriebenes PDF prüfen

**Bei fortgeschrittenen Signaturen** öffnest du die Datei in einem PDF-Programm, das Signaturen prüft, zum Beispiel Adobe Acrobat Reader oder Okular. Es zeigt jede Signatur mit Name und Zeitpunkt und sagt, ob die Datei verändert wurde. Als vertrauenswürdig gilt ihm eine Signatur erst, wenn es das **Stammzertifikat** kennt. Das kannst du in Tingbok bei den Unterschriften herunterladen. Installiere es nur, wenn du es von dort oder direkt vom Betrieb hast.

**Bei einfachen Signaturen** vergleichst du die Prüfsumme. Das unterschriebene PDF beginnt Byte für Byte mit der veröffentlichten Datei. Seine letzte Seite sagt, wie viele Bytes das sind und welche Prüfsumme (SHA-256) sie haben müssen. Unter Linux oder macOS, mit 48213 als Zahl der Bytes:

```sh
head -c 48213 protokoll-signed.pdf | sha256sum
```

Schreibe unter macOS `shasum -a 256` statt `sha256sum`. Vergleiche das Ergebnis dann mit der Prüfsumme auf der Seite über die Unterschriften in Tingbok, nicht nur mit der in der Datei: Wer eine Datei ändert, kann auch die Seite darin ändern.

Die letzte Seite kann Namen in lateinischer, griechischer und kyrillischer Schrift zeigen. Andere Zeichen, zum Beispiel chinesische, erscheinen als �. In Tingbok selbst werden sie angezeigt.

## Wenn eine Veröffentlichung zurückgezogen wird

Wird die Veröffentlichung eines Protokolls zurückgezogen, werden seine Unterschriften ungültig, auch wenn sich nichts ändert. Nach der nächsten Veröffentlichung müssen alle neu unterschreiben. Wer die internen Teile lesen darf, sieht die früheren Unterschriften weiterhin, als ungültig gekennzeichnet.

## Die Rollen einrichten

Wer eine Sitzungsart verwaltet, legt ihre Rollen dort unter **Unterschriften** an.

| Einstellung | Bedeutung |
| --- | --- |
| **Name** | Die Rolle, zum Beispiel Sitzungsleitung. Er steht neben der Unterschrift. |
| **Wer unterschreiben darf** | Eine Personengruppe. Jedes ihrer Mitglieder kann für die Rolle unterschreiben, nimm also auch Stellvertretungen auf. Die Mitglieder brauchen ein Konto. |
| **Stufe der Unterschriften** | Einfach oder fortgeschritten, dieselbe für alle Rollen. Die fortgeschrittene Stufe steht zur Wahl, sobald der Betrieb sie [eingerichtet](signature-certificates.md) hat. |
| **Erst nach der Genehmigung** | Das Protokoll wartet zuerst auf seine Genehmigung. Das braucht das Plugin **Sitzungen**; solange es deaktiviert ist, können Protokolle sofort unterschrieben werden. |
| **Tage bis zur Erinnerung** | Wer dann noch unterschreiben kann, bekommt noch eine Mail. 0 für keine Erinnerung. |

Rollen gelten für Protokolle, die ab dann veröffentlicht werden. Für ein älteres wählt jemand mit Bearbeitungsrecht auf dessen Seite **Unterschriften anfordern**. Spätere Änderungen gelten auch für Protokolle, die noch niemand unterschrieben hat; ein Protokoll mit einer Unterschrift behält seine Rollen und seine Stufe.

## Mails

Mails brauchen das Plugin **Mail**. Sag ohne dieses Plugin selbst Bescheid: Die Protokolle stehen unter **Zu unterschreiben**. Die Mails nennen das Protokoll und die Rolle und enthalten keinen Text des Protokolls. Bei Erinnerungen gelten die Einstellungen jeder Person.

## Personenbezogene Daten

Eine Unterschrift enthält den Namen, den die Person beim Unterschreiben hatte. Solange sie gilt, erhebt das Plugin Einspruch, wenn jemand die Daten dieser Person löschen will. Die Administration kann mit einer Begründung trotzdem fortfahren. Dann wird der Name entfernt, auch aus einem unterschriebenen PDF mit einfachen Signaturen, und die Unterschrift bleibt ohne ihn stehen.

**Ein unterschriebenes PDF mit fortgeschrittenen Signaturen behält den Namen.** Jede Änderung würde alle Signaturen darin ungültig machen, und die Datei ist der Nachweis, dass das Protokoll unterschrieben wurde. An allen anderen Stellen wird der Name entfernt. Wer unterschreibt, erfährt das vorher. Der Name bleibt auch in den Dateien, die schon heruntergeladen wurden. Ist die Veröffentlichung beendet, sind die Unterschriften ungültig, und das PDF wird samt dem Namen gelöscht.

## Für die Administration

Zum Unterschreiben braucht es einen Identitätsanbieter, der eine neue Anmeldung verlangt und sagt, wann sie stattfand. Tut er das nicht, kann niemand unterschreiben, und die Seite **Erneut anmelden** sagt, warum. Der Abschnitt über erneutes Anmelden in der README von Tingbok erklärt, was einzustellen ist.
