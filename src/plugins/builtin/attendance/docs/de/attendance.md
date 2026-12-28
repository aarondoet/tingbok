---
title: Anwesenheit
order: 10
audience: user
---

# Anwesenheit

Das Plugin **Anwesenheit** hält fest, wer an einer Sitzung teilgenommen hat: Mitglieder und Gäste aus dem Personenregister, ihre Ankunfts- und Abfahrtszeiten sowie die Statistik einer Sitzungsart. Wie die übrigen eingebauten Plugins ist es beim ersten Start eingeschaltet. Es braucht das Plugin **Personen**, das eingeschaltet bleiben muss.

## Anwesenheit erfassen

Jedes Protokoll hat in seiner Seitenleiste das Feld **Anwesenheit**, neben dem Text. Es ist allen sichtbar, die die internen Teile des Protokolls lesen dürfen; ändern können es nur Bearbeitende.

- **Erwartete Mitglieder** ist eine Liste zum Abhaken. Aufgeführt werden die Personen der erwarteten Gruppe der Sitzungsart (festgelegt im Abschnitt **Anwesenheit** auf der Seite der Sitzungsart). Anhaken markiert eine Person als anwesend, Abhaken als abwesend. Hat das Plugin **Sitzungen** sie eingeladen, steht ihre Antwort neben dem Namen. Eine Antwort ändert nichts an der Anwesenheit.
- **Teilnehmende** zeigt alle, die für das Protokoll erfasst sind; Gäste tragen die Kennzeichnung „Gast“. Jede Person hat eine Ankunfts- und eine Abfahrtszeit: Zeiten setzen und „Zeiten speichern“ wählen. Wer nur einen Teil der Sitzung da war, behält diese Zeiten, damit die Anwesenheit zu jeder Uhrzeit stimmt. „Entfernen“ nimmt die Person von der Liste.
- **Person aus dem Register hinzufügen** übernimmt jedes Mitglied, jeden Gast und jeden Kontakt aus dem Personenregister.
- **Gäste** fügt einen Gast mit Namen und optionaler Notiz hinzu. Ein Gast, der nicht im Register steht, wird dort angelegt und mit dem Protokoll erfasst.

Änderungen werden als Liste `attendees` im Kopf des Protokolltextes geschrieben, so wie es die Bearbeitung auch tut; der Text bleibt die einzige Quelle.

## Stimmgewichte und Vollmachten

Für gewichtete Abstimmungen (Anteile, mehrere Stimmen je Mitglied) kommt das **Stimmgewicht** eines Mitglieds aus der Gruppe der erwarteten Mitglieder der Sitzungsart (Personen, *Gruppen*: das Gewicht jedes Mitglieds). Ein Eintrag der Anwesenheitsliste kann für eine Sitzung ein anderes Gewicht angeben. Ohne beides ist das Gewicht 1.

Ein abwesendes Mitglied kann **per Vollmacht vertreten** werden: wer die Vollmacht hält, führt es unter `proxyFor` auf.

```yaml
attendees:
  - person: anna
    weight: 125
    proxyFor: [ben, P-4]
  - guest: Max Muster
    id: P-9
    proxyFor: [carla]
```

Solange die bevollmächtigte Person anwesend ist, zählt jede vertretene Person mit ihrem Gewicht als anwesend, für die Beschlussfähigkeit und für Abstimmungsarten, die die anwesenden Mitglieder zählen. Bei namentlichen Abstimmungen zählt der Name der bevollmächtigten Person für sie selbst und für alle, die sie vertritt. Auch ein Gast kann Vollmachten halten: der Gast zählt nicht, die vertretenen Personen schon. Es zählen nur Mitglieder; eine vertretene Person zählt einmal, auch wenn zwei Einträge sie nennen oder sie selbst anwesend ist (beides ergibt eine Warnung). Eine Sitzungsart kann begrenzen, wie viele Vollmachten eine Person halten darf (*Vollmachten je teilnehmender Person*); mehr ist ein Fehler.

## Wer abstimmen darf

Mitglieder dürfen abstimmen, Gäste und Kontakte nicht. Ein anderes Plugin kann anders entscheiden, zum Beispiel bei einem offenen Beitrag oder für einen Gast mit Stimmrecht. Der Bereich zeigt das dann bei der Person an, mit der Begründung des Plugins. Eine solche Entscheidung ändert alle Zahlen der Sitzung: Wer abstimmen darf, zählt als anwesendes Mitglied und zu allen Mitgliedern, wer nicht abstimmen darf, zählt als Gast, auch für die Beschlussfähigkeit.

Ein Plugin kann eine Person auch von einem einzelnen Antrag ausschließen, zum Beispiel wegen eines Interessenkonflikts. Das betrifft nur das Ergebnis dieses Antrags und eine Abstimmung darüber, deshalb zeigt der Bereich es nicht an.

## Beschlussfähigkeit

Eine Sitzungsart kann im Abschnitt **Anwesenheit** ihrer Seite eine **Beschlussfähigkeit** festlegen: eine Mindestzahl anwesender Mitglieder und einen Anteil aller Mitglieder (zum Beispiel mehr als 1/2), nach Köpfen oder nach Stimmgewicht. „Alle Mitglieder“ sind die Mitglieder der Gruppe der erwarteten Mitglieder; ein Anteil braucht daher eine solche Gruppe. Alle, die die Sitzungsart verwalten, können diese Einstellungen ändern.

Der Abschnitt **Anwesend** im Bereich zeigt die anwesenden Mitglieder (mit Vollmachten), ihr Stimmgewicht, die Gäste und ob die Sitzung beschlussfähig ist. Am Tag der Sitzung zählt er zur aktuellen Uhrzeit, sodass Mitglieder berücksichtigt werden, die gekommen oder gegangen sind; wähle eine andere Uhrzeit, um es für diesen Zeitpunkt zu prüfen, oder **Ganze Sitzung** für alle, die irgendwann anwesend waren. Ankunft und Weggang zählen nur, wo ihre Uhrzeiten erfasst sind.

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
