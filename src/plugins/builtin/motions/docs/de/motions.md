---
title: Anträge
order: 10
audience: user
---

# Anträge

Das Plugin **Anträge** hält Anträge und Beschlüsse mit ihren Abstimmungen fest und verfolgt sie über mehrere Sitzungen. Es ist wie die anderen eingebauten Plugins vom ersten Start an aktiv und funktioniert allein. Mit dem Plugin **Personen** wählst du Antragstellende als Personen aus, mit **Anwesenheit** können Regeln die anwesenden Mitglieder zählen, mit **Drucker** lässt sich ein Beschlussblatt drucken.

## Einen Antrag schreiben

Ein Antrag ist ein **motion**-Block: oben seine Einstellungen, darunter sein Text. `decision` ist ein anderer Name für denselben Block.

````markdown
```motion
---
proposers: [anna, ben]
votes: 5/1/2
status: accepted
---
Wir kaufen einen neuen Schuppen.
```
````

| Einstellung | Bedeutung |
| --- | --- |
| `status` | `accepted` (angenommen) oder `declined` (abgelehnt). Solange der Antrag offen ist, weglassen. |
| `rationale` | Warum so entschieden wurde, in einer Zeile mit höchstens 500 Zeichen, etwa „Zwei Drittel waren nötig.“. Die Begründung gehört zum Status, der daneben steht. |
| `votes` | Dafür, dagegen und Enthaltungen: `5/1/2`, oder Namen je Wahl: `{for: [anna], against: [ben]}`. |
| `category` | Die Abstimmungsart, nach der die Stimmen bewertet werden. |
| `weightedVotes` | Dafür, dagegen und Enthaltungen nach Stimmgewicht, etwa Anteilen: `120/30/10`. Nur für eine Abstimmungsart, die Gewichte zählt; namentliche Stimmen werden von selbst summiert. |
| `time` | Wann abgestimmt wurde, als `HH:mm`. Es zählt die Anwesenheit zu dieser Zeit. |
| `casting` | Der Stichentscheid der Sitzungsleitung bei Stimmengleichheit: `for` (dafür) oder `against` (dagegen). Nur für eine Abstimmungsart, die ihn erlaubt. |
| `proposers` | Wer den Antrag gestellt hat: Kürzel oder Namen. |
| `tags` | Schlagwörter; `#tag` im Text wirkt genauso. |

Im Editor schreibt `motion @anna 5/1/2 accepted` den Block für dich.

Seine Nummer (`M-1`, `M-2`, …) bekommt ein Antrag, sobald das Protokoll gespeichert wird. Wiederhole die Nummer in einem späteren Protokoll, um den Antrag fortzuführen; was du weglässt, wird übernommen. Mit `[[M-1]]` verweist du auf ihn. Eine Nummer, die noch keinem Antrag gegeben wurde, selbst zu tippen, ist ein Fehler: Er blockiert die Veröffentlichung und legt keinen Antrag an. Anträge sind immer öffentlich und können nicht in einem internen Teil stehen.

Unter einem Antrag in der Vorschau des Editors änderst du mit **Abstimmung eintragen** Stimmen, Zeit der Abstimmung, Stimmen nach Gewicht, Stichentscheid, Status mit Begründung und Antragstellende. Die Begründung gehört zum Protokoll: Sie steht überall, wo der Antrag steht, auch auf der öffentlichen Seite und auf dem Beschlussblatt. Wer am Sitzungstag Stimmen ohne Zeit einträgt, bekommt die aktuelle Zeit eingetragen.

## Abstimmungsarten

Die Administration legt die Abstimmungsarten auf der Seite **Plugins** unter *Abstimmungsarten* fest. Eine Abstimmungsart hat eine oder mehrere **Bedingungen**; angenommen ist ein Antrag nur, wenn alle erfüllt sind. Eine Bedingung ist eine von diesen:

- **ein Anteil der Ja-Stimmen**: wie groß und wovon (von den abgegebenen Stimmen, den anwesenden oder allen Mitgliedern), ob er *erreicht* oder *überschritten* werden muss (eine einfache Mehrheit ist mehr als die Hälfte, ein Patt ist also nicht angenommen) und ob Enthaltungen als Nein zählen;
- **eine Mindestzahl an Ja-Stimmen**, etwa mindestens 3;
- **höchstens so viele Enthaltungen**, als Anteil der abgegebenen Stimmen, der anwesenden oder aller Mitglieder.

Jede Bedingung zählt Köpfe oder **Stimmgewichte** (siehe Anwesenheit: ein Mitglied kann mehrere Stimmen haben, etwa Anteile). „Zwei Drittel der abgegebenen Stimmen und mehr als die Hälfte aller Anteile“ sind zum Beispiel zwei Bedingungen.

Eine Abstimmungsart kann außerdem haben:

- eine **Beschlussfähigkeit**: keine, die der Sitzung (die für die Sitzungsart unter Anwesenheit eingestellte) oder eine eigene (eine Mindestzahl anwesender Mitglieder, ein Anteil aller Mitglieder oder beides, nach Köpfen oder nach Gewicht). Ohne Beschlussfähigkeit gibt es kein Ergebnis. Eine *vermutete* Beschlussfähigkeit schlägt das Ergebnis trotzdem vor, mit einer Warnung, und übernimmt es nie von selbst;
- den **Stichentscheid der Sitzungsleitung**, der eine genaue Stimmengleichheit entscheidet: trage ihn mit den Stimmen als `casting` ein;
- ob das Ergebnis automatisch ins Protokoll geschrieben wird.

Die anwesenden Mitglieder werden zur Zeit der Abstimmung (`time`) gezählt, ohne Zeit über die ganze Sitzung. Ein Mitglied, für das jemand eine Vollmacht hat, zählt als anwesend, und die namentliche Stimme der bevollmächtigten Person zählt auch für es. Gäste stimmen nicht ab und werden nicht mitgezählt.

Abstimmungsarten, die vor den Bedingungen gespeichert wurden, behalten ihre Bedeutung: Sie gelten als eine Anteilsbedingung, dazu eine Grenze für Enthaltungen und eine Beschlussfähigkeit, wenn sie eine hatten.

Der Editor warnt vor einer Abstimmung ohne Beschlussfähigkeit, vor einem Stichentscheid ohne Stimmengleichheit oder in einer Abstimmungsart, die keinen erlaubt, und vor Stimmen nach Gewicht in einer Abstimmungsart, die keine Gewichte zählt.

Ein Antrag mit Stimmen und Abstimmungsart, aber ohne Status, zeigt das **vorgeschlagene Ergebnis**; **Übernehmen** schreibt es. Eine Abstimmungsart mit automatischem Ergebnis schreibt es beim Speichern des Protokolls.

Andere Plugins können eigene Regeln ergänzen. Ein solches Plugin kann das Ergebnis einer Abstimmung anstelle der Abstimmungsart bestimmen, mit einer Begründung, die dann als `rationale` eingetragen wird. Es kann eine Entscheidung auch ablehnen: **Übernehmen** und **Abstimmung eintragen** sagen dann, warum, und eine Abstimmungsart, die ihr Ergebnis selbst einträgt, lässt den Antrag offen. Ein von Hand eingetippter Status wird mit derselben Begründung als Problem angezeigt, und das Protokoll lässt sich erst veröffentlichen, wenn der Status geändert ist oder das Plugin zustimmt.

Jede Sitzungsart hat auf ihrer Seite eigene Einstellungen für Anträge: die **Standard-Abstimmungsart** für Anträge ohne eigene Angabe, ob der Mehrheitsplatzhalter erlaubt ist und, mit Personen, die Gruppe, deren Mitglieder Anträge stellen dürfen. Eine Abstimmungsart, die Standard einer Sitzungsart ist, lässt sich nicht entfernen.

„Alle Mitglieder“ zählt die Mitglieder der Gruppe der erwarteten Mitglieder der Sitzungsart (siehe Anwesenheit).

### Der Mehrheitsplatzhalter M

Ist die Mehrheit offensichtlich, schreibe `M` statt der Zahl der Ja-Stimmen: `M/0/1`. Das bedeutet „die nötige Mehrheit wurde erreicht“. Es ist nur erlaubt, wenn Abstimmungsart und Sitzungsart es beide zulassen.

## Anträge finden

**Anträge** in der Navigation listet alle Anträge, die du sehen darfst. Filtere nach Sitzungsart, Status (auch offen), Abstimmungsart und Antragstellenden. Die Seite eines Antrags zeigt jedes Protokoll, in dem er vorkommt, mit dem Stand und den Stimmen dort.

Ein Antrag gehört zu der Sitzungsart, in deren Protokoll er zuerst stand, auch wenn eine andere ihn fortführt.

Ein anderes Plugin kann Anträge ergänzen, die **ohne Sitzung entschieden** wurden, zum Beispiel im Umlaufverfahren. Ein solcher Antrag hat wie jeder andere eine Nummer, einen Text und ein Ergebnis, und seine Seite nennt den Tag der Entscheidung. Zuerst sehen ihn nur Personen, die die internen Teile der Sitzungsart lesen dürfen. Sobald das Protokoll, das ihn festhält, veröffentlicht ist, sehen ihn alle, die dieses Protokoll lesen dürfen, und die Seite des Antrags verweist darauf.

## Beschlussblätter

Beim Veröffentlichen eines Protokolls wird für jeden entschiedenen Antrag ein Beschlussblatt als PDF gespeichert, sofern die Administration das nicht abschaltet. Du lädst es auf der Seite des Antrags herunter. Ist ein Drucker eingerichtet, druckt **Beschlussblatt drucken** unter einem Antrag es aus.
