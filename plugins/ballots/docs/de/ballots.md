---
title: Abstimmungen
order: 10
audience: user
---

# Abstimmungen

Das Plugin **Abstimmungen** führt die Abstimmungen über die Anträge einer Sitzung durch: im Raum ausgezählt, per namentlichem Aufruf oder auf den eigenen Geräten, namentlich oder geheim. Am Ende einer Abstimmung wird das Ergebnis in den Antrag im Protokoll geschrieben. Es baut auf den Plugins **Personen**, **Anwesenheit** und **Anträge** auf, die aktiviert sein müssen.

## Eine Abstimmung eröffnen

Alle, die das Protokoll bearbeiten dürfen, können Abstimmungen leiten. Öffnen Sie **Abstimmungen** neben dem Protokoll oder **Über M-… abstimmen** unter dem Antrag in der Vorschau des Editors. Ein Antrag bekommt seine Nummer, wenn das Protokoll gespeichert wird. Abgestimmt werden kann nur über einen Antrag mit Nummer und ohne Status.

1. Wählen Sie den Antrag.
2. Wählen Sie die Art der Abstimmung.
3. Prüfen Sie unter **Stimmberechtigte**, wer abstimmen darf.
4. Wählen Sie **Abstimmung eröffnen**.

Stimmberechtigt sind die Mitglieder, die laut Anwesenheit bei der Eröffnung da sind. Ein anderes Plugin kann das Stimmrecht geben oder entziehen, auch für einen einzelnen Antrag; **Stimmberechtigte** zeigt, wer über den gewählten Antrag abstimmen darf. Danach ändert sich die Liste nicht mehr. Kommt jemand später dazu, verwerfen Sie die Abstimmung und eröffnen sie neu. Am Tag der Sitzung wird die Uhrzeit der Eröffnung als `time` in den Antrag geschrieben. An einem anderen Tag dürfen alle abstimmen, die an der Sitzung teilgenommen haben, und es wird keine Uhrzeit geschrieben.

Wer eine Vollmacht hat, stimmt auch für die vertretenen Personen ab.

## Arten der Abstimmung

| Art | Ablauf | Was im Protokoll steht |
| --- | --- | --- |
| **Im Raum auszählen** | Sie zählen Handzeichen oder Stimmzettel und tragen die Zahlen ein. | Die Zahlen |
| **Namentlicher Aufruf** | Sie rufen die Stimmberechtigten einzeln auf und tragen ein, was sie sagen. | Die Namen |
| **Auf Geräten, namentlich** | Alle stimmen auf ihrem eigenen Gerät ab. | Die Namen |
| **Auf Geräten, geheim** | Alle stimmen auf ihrem eigenen Gerät ab, und keine Stimme wird mit einem Namen gespeichert. | Die Zahlen |

- **Auszählen:** Jede große Schaltfläche zählt eine Stimme dazu. Solange eine davon den Fokus hat, zählen die Tasten **1**, **2** und **3** eine Ja-Stimme, eine Nein-Stimme oder eine Enthaltung, und die **Rücktaste** nimmt die letzte zurück. Sie können die Zahlen auch eintippen. Zählt die Kategorie des Antrags Stimmgewichte, tragen Sie auch deren Summen ein.
- **Namentlicher Aufruf:** Auf den Schaltflächen einer Person wählen die Tasten **1**, **2** und **3** eine Antwort und gehen zur nächsten Person weiter. Ein zweiter Klick auf dieselbe Antwort nimmt sie zurück.

## Auf dem eigenen Gerät abstimmen

Zum Abstimmen brauchen Sie ein Konto, das zu einer stimmberechtigten Person gehört. Solange eine Abstimmung offen ist, steht neben dem Protokoll **Jetzt abstimmen**. Wählen Sie eine Antwort und bestätigen Sie sie. Ihre Stimme ist endgültig.

In einer namentlichen Abstimmung zählt Ihre Stimme auch für die Personen, die Sie vertreten. In einer geheimen Abstimmung geben Sie nacheinander eine Stimme für sich und eine für jede dieser Personen ab.

Für eine geheime Abstimmung bekommt Ihr Browser einen Stimmzettel, sobald Sie die Seite öffnen. Nur dieser Browser kann Ihre Stimme abgeben. Wechseln Sie bis dahin nicht das Gerät oder den Browser, schließen Sie kein privates Fenster, und löschen Sie nicht die Daten des Browsers. Ein verlorener Stimmzettel kann nicht ersetzt werden.

### Personen ohne Gerät

- **Namentlich:** Wer die Abstimmung leitet, trägt neben dem Namen ein, was die Person sagt. Ein solcher Eintrag kann bis zum Ende der Abstimmung berichtigt werden. Eine Stimme, die jemand auf dem eigenen Gerät abgegeben hat, kann niemand ändern.
- **Geheim:** Sammeln Sie Stimmen auf Papier und tragen Sie die Zahlen ein, bevor Sie die Abstimmung beenden. Es können höchstens so viele eingetragen werden, wie es Stimmberechtigte gibt, die keinen Stimmzettel auf einem Gerät bekommen haben.

## Eine Abstimmung beenden

Solange eine Abstimmung offen ist, sehen alle nur, wie viele Stimmen abgegeben wurden. Wer sie leitet, sieht auch, wer noch nicht abgestimmt hat. Den Zwischenstand sieht niemand.

**Abstimmung beenden** zählt die Stimmen zusammen und schreibt sie in den Antrag, anstelle von Stimmen, die dort schon stehen. Ob der Antrag angenommen ist, ergibt sich dann aus seiner Abstimmungskategorie, wie in der Anleitung des Plugins **Anträge** beschrieben. Konnte das Ergebnis nicht geschrieben werden, etwa weil der Antrag gelöscht wurde, steht das bei der Abstimmung. Beheben Sie die Ursache und wählen Sie **Jetzt schreiben**.

**Abstimmung verwerfen** beendet sie ohne Ergebnis und löscht ihre Stimmen.

## Wann eine Abstimmung nicht möglich ist

- **Namentlich oder mit Aufruf:** Es können höchstens 200 Personen abstimmen, und keine zwei dürfen mit demselben Namen geschrieben werden. Geben Sie einer davon ein Kürzel.
- **Geheim:** nicht bei einem Antrag, dessen Kategorie Stimmgewichte zählt, denn ein Gewicht könnte verraten, wer wie gestimmt hat. Stimmen Sie namentlich ab oder zählen Sie im Raum aus.
- In einem veröffentlichten Protokoll kann nicht mehr abgestimmt werden.

## Wie geheim eine geheime Abstimmung ist

Ihr Browser erzeugt den Stimmzettel, und Tingbok unterschreibt ihn, ohne ihn zu sehen. Die Stimme wird dann ohne Ihr Konto gesendet. Tingbok speichert, dass Sie einen Stimmzettel bekommen haben und wie viele Stimmen jede Antwort hat, aber nichts, was beides verbindet. Weder die Administration noch eine Sicherung der Datenbank kann danach sagen, wie Sie gestimmt haben. Am Ende der Abstimmung werden auch die Liste der Stimmberechtigten und die benutzten Stimmzettel gelöscht.

Das hat Grenzen:

- Schon das Ergebnis kann Stimmen verraten: wenn alle gleich stimmen oder nur sehr wenige abstimmen.
- Wer den Server betreibt und während der Abstimmung das Netzwerk beobachtet, sieht, von welcher Adresse welche Stimme kommt. Dasselbe gilt für das Protokoll eines Reverse-Proxys, wenn es Adressen und den Inhalt oder die genaue Zeit der Anfragen festhält.
- Sie müssen darauf vertrauen, dass auf dem Server diese Software unverändert läuft. Eine veränderte könnte eine Stimme erkennbar machen.
- Niemand kann hinterher prüfen, ob die eigene Stimme gezählt wurde, und nichts hindert jemanden daran, anderen die eigene Stimme zu zeigen.

Es ist **kein zertifiziertes Wahlsystem**. Nutzen Sie es nicht für Wahlen oder Abstimmungen, für die ein Gesetz oder Ihre Satzung ein solches verlangt.

## Für die Administration

- **Geheime Abstimmungen brauchen HTTPS.** Browser bieten die nötige Verschlüsselung nur auf sicheren Adressen an.
- Ein Reverse-Proxy sollte den Inhalt von Anfragen nicht aufzeichnen. Um geheime Abstimmungen weiter zu schützen, nehmen Sie den Pfad `/api/v1/plugins/tingbok/ballots/cast` von seinem Zugriffsprotokoll aus.
- **Was gespeichert bleibt:** von einer namentlichen Abstimmung, wer wie gestimmt hat, auch für wen. Das ist der Datenbestand **Namentliche Stimmen** in den Aufbewahrungsregeln und im Export der Daten einer Person. Von einer geheimen oder ausgezählten Abstimmung bleiben nur die Zahlen. Das Löschen alter Stimmen ändert das Protokoll nicht. Wird ein Protokoll gelöscht, verschwinden auch seine Abstimmungen.
