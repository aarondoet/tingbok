---
title: Anwesenheit
order: 10
audience: user
---

# Anwesenheit

Das Plugin **Anwesenheit** hält fest, wer an einer Sitzung teilgenommen hat: Mitglieder und Gäste aus dem Personenregister, ihre Ankunfts- und Abfahrtszeiten sowie die Statistik einer Sitzungsart. Wie die übrigen eingebauten Plugins ist es beim ersten Start eingeschaltet. Es braucht das Plugin **Personen**, das eingeschaltet bleiben muss.

## Anwesenheit erfassen

Jedes Protokoll hat in seiner Seitenleiste das Feld **Anwesenheit**, neben dem Text. Es ist allen sichtbar, die die internen Teile des Protokolls lesen dürfen; ändern können es nur Bearbeitende.

- **Erwartete Mitglieder** ist eine Liste zum Abhaken. Aufgeführt werden die Personen der erwarteten Gruppe der Sitzungsart (in deren Einstellungen festgelegt). Anhaken markiert eine Person als anwesend, Abhaken als abwesend.
- **Teilnehmende** zeigt alle, die für das Protokoll erfasst sind; Gäste tragen die Kennzeichnung „Gast“. Jede Person hat eine Ankunfts- und eine Abfahrtszeit: Zeiten setzen und „Zeiten speichern“ wählen. Wer nur einen Teil der Sitzung da war, behält diese Zeiten, damit die Anwesenheit zu jeder Uhrzeit stimmt. „Entfernen“ nimmt die Person von der Liste.
- **Person aus dem Register hinzufügen** übernimmt jedes Mitglied, jeden Gast und jeden Kontakt aus dem Personenregister.
- **Gäste** fügt einen Gast mit Namen und optionaler Notiz hinzu. Ein Gast, der nicht im Register steht, wird dort angelegt und mit dem Protokoll erfasst.

Änderungen werden als Liste `attendees` im Kopf des Protokolltextes geschrieben, so wie es die Bearbeitung auch tut; der Text bleibt die einzige Quelle.

## Gäste mit gleichem Namen

Erhält ein neuer Gast den Namen einer Person aus dem Register, erscheint der Hinweis „Eine Person namens … existiert: dieselbe Person?“. Beide werden nie automatisch zusammengeführt: ist es dieselbe Person, nimm sie aus dem Register. Archivierte Personen zählen dabei nicht.

## Archivierte Personen

Ein Eintrag, der eine archivierte Person über ihr Kürzel nennt, erhält den Hinweis „… ist archiviert“. Der Eintrag bleibt in der Liste und zählt weiterhin in der Historie: wer das Register verlassen hat, war bei den früheren Sitzungen trotzdem dabei.

## Ein Gast bleibt im Register

Ein Gast wird im Personenregister angelegt, wenn er einem Protokoll hinzugefügt wird. Scheitert danach das Speichern des Protokolls, kann der Gast im Register stehen, ohne dass ein Protokoll ihn nennt. Das schadet nicht: Er erscheint in der Personenliste als Gast, und eine Administratorin oder ein Administrator kann ihn dort archivieren.

## Statistik

Die Seite **Anwesenheitsstatistik** (unter den Seiten des Plugins) zeigt für eine Sitzungsart und einen optionalen Zeitraum:

- wie viele Protokolle eine erfasste Anwesenheit haben, und
- je Person: die Zahl der Protokolle, an denen sie teilgenommen hat, ihre **Quote** (Protokolle mit Teilnahme geteilt durch die gezählten Protokolle) und das Datum der ersten Teilnahme.

Gezählt werden nur Protokolle mit erfasster Anwesenheit. Ein Protokoll ohne jede erfasste Anwesenheit gehört nicht zur Quote, eine geplante Sitzung senkt sie also nicht.

Die Seite listet die Sitzungsarten, die du intern lesen darfst. Die Zahlen einer Sitzungsart brauchen dieselbe Berechtigung zum internen Lesen wie ihre Protokolle; die Seite selbst braucht die Berechtigung „Anwesenheitsstatistiken ansehen“, die jede angemeldete Person hat.

## Zu beachten

- Die Statistik wird kurz nach dem Speichern des Protokolls neu aufgebaut, nicht im selben Augenblick. Eine Zahl kann um wenige Sekunden zurückliegen.
- Ein gelöschtes Protokoll verschwindet mit seiner Anwesenheit aus der Statistik.
- Das Feld braucht JavaScript.
