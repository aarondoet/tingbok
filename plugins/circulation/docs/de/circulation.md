---
title: Umlaufbeschlüsse
order: 15
audience: user
---

# Umlaufbeschlüsse

Mit dem Plugin **Umlaufbeschlüsse** entscheidet eine Gruppe ohne Sitzung: Jemand schreibt einen Beschluss, alle Stimmberechtigten bekommen eine Mail und stimmen bis zu einer Frist ab, und das nächste Protokoll hält das Ergebnis fest. Es baut auf den Plugins **Personen**, **Anträge** und **Abstimmungen** auf, die aktiviert sein müssen, ebenso **Anwesenheit**, das die Abstimmungen brauchen.

**Ob ihr so entscheiden dürft, sagen eure Satzung und das Gesetz**, ebenso Form, Frist und Mehrheit. Tingbok zählt die Stimmen und führt Buch; es prüft nicht, ob ein Beschluss gültig ist.

## Einen Beschluss starten

Wer die Protokolle eines Sitzungstyps bearbeiten darf, kann dessen Umlaufbeschlüsse starten. Was eine Abstimmung braucht, steht in den *Arten* von Beschlüssen, siehe [unten](#die-arten-einrichten).

1. Öffne **Umlaufbeschlüsse** in der Navigation und wähle **Neuer Umlaufbeschluss** für den Sitzungstyp.
2. Wähle die Art und gib Titel, Text und Frist ein. Der Text ist reiner Text, so wie er im Protokoll stehen wird.
3. Speichere den Entwurf. Er bekommt eine Nummer wie R-7. Nur wer den Sitzungstyp bearbeiten darf, sieht ihn.
4. Füge bei Bedarf Dateien hinzu, bis zu 10 mit je höchstens 10 MB. Der Betrieb der Instanz kann weniger erlauben.
5. Prüfe, wie viele Personen abstimmen können. Die Seite nennt alle, die nicht abstimmen können oder keine Mail bekommen.
6. Wähle **Abstimmung starten**.

Ab dann lässt sich am Beschluss nichts mehr ändern, und spätere Änderungen an der Art oder der Gruppe wirken sich nicht aus. Wenn etwas nicht stimmt, ziehe ihn zurück und starte einen neuen.

## Abstimmen

Alle Stimmberechtigten bekommen eine Mail mit einem Link und sehen die Frist in ihrem Kalender, wenn das Plugin **Kalender** aktiviert ist. Die Mail nennt den Titel, enthält aber weder Text noch Dateien.

- **Mit Konto** meldest du dich an und stimmst auf der Seite des Beschlusses ab.
- **Ohne Konto** bekommst du einen persönlichen Link, wenn die Art das erlaubt. Er funktioniert ohne Anmeldung, wer ihn hat, kann also in deinem Namen abstimmen. Leite die Mail nicht weiter.

Du stimmst **dafür** oder **dagegen**, oder du **enthältst** dich. Nimm bei einer geheimen Abstimmung den Browser, in dem du die Seite zuerst geöffnet hast: Nur dieser kann deine Stimme abgeben. Eine Stimme ist endgültig, außer die Seite sagt, dass du sie bis zur Frist ändern kannst.

Solange die Abstimmung läuft, zeigt die Seite, wie viele abgestimmt haben, aber nicht wie. Wer einige Tage vor der Frist noch nicht abgestimmt hat, bekommt eine Erinnerung, außer die Person hat Erinnerungen abgeschaltet.

### Kommentare

Du kannst zu deiner Stimme einen Kommentar schreiben. Nach dem Ende sehen ihn alle Beteiligten und alle, die die internen Teile der Protokolle lesen dürfen, **mit deinem Namen, auch bei geheimer Abstimmung**. Kommentare kommen nicht ins Protokoll.

## Wenn eine Abstimmung endet

Eine Abstimmung endet mit der Frist, oder sobald alle abgestimmt haben. Wo sich Stimmen ändern lassen, läuft sie immer bis zur Frist. Wer sie gestartet hat oder den Sitzungstyp verwaltet, kann vorher zweierlei tun:

- **Abstimmung beenden:** Die bis dahin abgegebenen Stimmen entscheiden.
- **Zurückziehen:** Die Stimmen werden gelöscht, und nichts ist entschieden.

| Ergebnis | Bedeutung |
| --- | --- |
| **Angenommen** | Die Mehrheit der Art wurde erreicht. |
| **Abgelehnt** | Sie wurde nicht erreicht. |
| **Ungültig** | Zu wenige haben abgestimmt. |
| **Zurückgezogen** | Jemand hat ihn zurückgezogen. |

Nur abgegebene Stimmen zählen. Wer schweigt, hat weder zugestimmt noch sich enthalten.

## Antrag und Protokoll

Ein angenommener oder abgelehnter Beschluss wird sofort zu einem Antrag, mit einer Nummer wie M-12, seinen Stimmen und seiner Mehrheit. Du findest ihn unter den Anträgen und in der Suche wie jede andere Entscheidung.

Außerdem wird der Beschluss in das nächste geplante Protokoll geschrieben, unter einem eigenen Tagesordnungspunkt: Titel, Text, Datum, Ergebnis, Stimmen, wie viele Stimmen über persönliche Links kamen, und die Nummer des Antrags. Ist kein Protokoll geplant, geschieht das, sobald es eines gibt. Wird das Protokoll gelöscht, bekommt das nächste den Eintrag. Auch zurückgezogene und ungültige Beschlüsse werden festgehalten, werden aber nicht zu einem Antrag.

**Wer sieht das Ergebnis?** Alle Stimmberechtigten und alle, die die internen Teile der Protokolle des Sitzungstyps lesen dürfen. Alle anderen sehen es, und auch den Antrag, erst, wenn das Protokoll mit dem Eintrag veröffentlicht ist. Wird der Eintrag aus dem Protokoll genommen oder in einen internen Teil gesetzt, bleibt der Antrag intern.

### Protokolle genehmigen

Mit dem Plugin **Sitzungen** kann ein Beschluss ein veröffentlichtes Protokoll genehmigen. Wähle es im Entwurf unter **Genehmigt das Protokoll**. Wird der Beschluss angenommen, gilt das Protokoll als im Umlaufverfahren genehmigt.

## Die Arten einrichten

Wer einen Sitzungstyp verwaltet, legt dort unter **Umlaufbeschlüsse** die Arten von Beschlüssen an. Du brauchst eine Personengruppe und eine Abstimmungskategorie des Plugins **Anträge**, die die Administration anlegt.

| Einstellung | Bedeutung |
| --- | --- |
| **Wer abstimmt** | Die Mitglieder einer Personengruppe beim Start der Abstimmung. |
| **Mehrheit** | Eine Abstimmungskategorie. „Alle Mitglieder“ meint darin alle, die abstimmen können, „anwesende Mitglieder“ alle, die abgestimmt haben. |
| **Jede Stimme muss ein Ja sein** | Eine Gegenstimme oder eine Enthaltung lehnt den Beschluss ab. |
| **Mindestbeteiligung** | Stimmen weniger ab, ist der Beschluss ungültig. 100 Prozent heißt alle. |
| **Art der Abstimmung** | Namentlich oder geheim. Eine Kategorie, die Stimmgewichte zählt, braucht namentliche Stimmen. |
| **Stimmen ändern** | Namentliche Stimmen lassen sich bis zur Frist ändern. |
| **Namen im Protokoll** | Das Protokoll nennt, wer wie abgestimmt hat. Sonst stehen dort nur die Zahlen. |
| **Personen ohne Konto** | Sie bekommen einen persönlichen Link und stimmen ohne Anmeldung ab. |
| **Dauer und Erinnerung** | Die vorgeschlagene Frist, und wie viele Tage davor die Erinnerung kommt. |
| **Festgehalten in** | Der Sitzungstyp, dessen nächstes Protokoll das Ergebnis festhält, und der Titel des Tagesordnungspunkts. |

Eine Art lässt sich jederzeit entfernen. Laufende Abstimmungen und frühere Ergebnisse bleiben.

### Namentlich oder geheim

Bei einer **namentlichen** Abstimmung sehen alle, die die internen Teile der Protokolle lesen dürfen, nach dem Ende, wer wie abgestimmt hat und wessen Stimme über einen persönlichen Link kam. Alle anderen sehen Zahlen, außer die Art setzt die Namen ins Protokoll.

Bei einer **geheimen** Abstimmung speichert Tingbok nicht, wer wie abgestimmt hat, sondern nur, wer abgestimmt hat, damit niemand zweimal abstimmt. Wenn nur sehr wenige abstimmen oder alle gleich, können schon die Zahlen Stimmen verraten. Was die Geheimhaltung sonst noch begrenzt, erklärt die Anleitung des Plugins **Abstimmungen**. Es ist kein zertifiziertes Wahlsystem: Nutze es nicht, wo ein Gesetz oder eure Satzung ein solches verlangt.

## Mails

Für Mails braucht es das Plugin **E-Mail**. Alle Beteiligten bekommen eine, wenn die Abstimmung startet, und eine, wenn sie endet oder zurückgezogen wird. Ohne Mail sagst du den Personen selbst Bescheid: Sie finden offene Abstimmungen unter **Umlaufbeschlüsse**. Persönliche Links kommen nur per Mail.

## Alte Beschlüsse löschen

Mit dem Plugin **Aufbewahrung** lassen sich beendete Beschlüsse samt Dateien und Kommentaren nach einiger Zeit löschen. Der Antrag und der Eintrag im Protokoll bleiben.
