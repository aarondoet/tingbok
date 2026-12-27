---
title: Aufgaben
order: 10
audience: user
---

# Aufgaben

Das Plugin **Aufgaben** verfolgt Aufgaben von Protokoll zu Protokoll. Es ist beim ersten Start eingeschaltet, wie die anderen mitgelieferten Plugins. Es funktioniert allein. Mit dem **Personen**-Plugin haben Aufgaben Zuständige; mit **Kalender** und **E-Mail** kommen ihre Fristen in Kalender und es werden Erinnerungen verschickt.

## Eine Aufgabe schreiben

Eine Aufgabenzeile ist eine Aufgabe:

```markdown
- [ ] Schuppen streichen {assignees=anna due=2027-04-01}
- [/] Farbe bestellen
- [?] Vermieter fragen {waiting="seine Antwort" since=2027-03-02}
```

Das Kästchen gibt den Status an: `[ ]` offen, `[/]` in Arbeit, `[?]` wartend, `[x]` erledigt, `[-]` geschlossen. Eine Aufgabe hat genau einen Status.

Eine längere Aufgabe ist ein **todo**-Block, mit den Angaben oben und beliebigem Text darunter:

````markdown
```todo
---
status: open
assignees: [anna, vorstand]
due: 2027-04-01
tags: [garten]
---
Schuppen streichen.

Vorher die Farbe kaufen.
```
````

| Angabe | Bedeutung |
| --- | --- |
| `assignees` | Namenskürzel von Personen oder Personengruppen. |
| `due`, `start` | Daten (`2027-04-01`). |
| `waiting`, `since` | Worauf eine wartende Aufgabe wartet, und seit wann. |
| `tags` | Stichwörter zum Filtern. |
| `remind` | Eine zusätzliche Erinnerung, siehe unten. |

Passt eine Aufgabe nicht mehr in eine Zeile, schreibt der Editor sie bei der nächsten Änderung an ihr als todo-Block.

## Nummern, Entwürfe und spätere Protokolle

Eine Aufgabe bekommt ihre Nummer (`T-1`, `T-2`, …), wenn ihr Protokoll kompiliert wird, also nicht schon beim Tippen. Bis ihr erstes Protokoll veröffentlicht ist, ist sie als **Entwurf** gekennzeichnet. Sie funktioniert bereits wie jede andere: Erinnerungen und Fristentermine laufen ab dem Kompilieren.

Mit der Nummer sprichst du eine Aufgabe wieder an und änderst sie: `- [x] {#T-1}` in einem späteren Protokoll erledigt sie. Was ein späteres Protokoll weglässt, bleibt wie es war. `[[T-1]]` verweist nur auf sie. Eine Nummer, die noch keiner Aufgabe gegeben wurde, selbst zu tippen, ist ein Fehler: Er blockiert die Veröffentlichung und legt keine Aufgabe an.

Wird eine Aufgabe aus dem Protokoll entfernt, in dem sie begonnen hat, und neu kompiliert, wird sie gelöscht, außer ein späteres Protokoll enthält sie noch. Bereits verschickte Mails lassen sich nicht zurückholen.

Eine Aufgabe gehört zur Sitzungsart des Protokolls, in dem sie begonnen hat.

## Eine Aufgabe außerhalb eines Protokolls ändern

Du musst nicht auf die nächste Sitzung warten, um etwas abzuhaken. In den Aufgabenlisten und auf der Seite einer Aufgabe:

- Die Zuständigen, direkt oder über eine Personengruppe, können den **Status** ändern.
- Wer die Protokolle der Sitzungsart der Aufgabe bearbeiten darf, kann auch Zuständige, Daten, Tags und das, worauf sie wartet, ändern: mit **Ändern** auf der Seite der Aufgabe.

Der Text einer Aufgabe bleibt, wie er im Protokoll steht. Die Protokolle selbst ändern sich nicht: Ein veröffentlichtes sagt weiterhin, was in der Sitzung vereinbart wurde. Die Seite der Aufgabe listet unter **Außerhalb von Protokollen geändert**, wer wann was geändert hat.

**Der neueste Eintrag zählt.** Was danach jemand in ein Protokoll schreibt, gilt wieder. Eine Zeile, die schon vorher in einem Protokoll stand und seither nicht geändert wurde, zählt nicht: Eine Aufgabe, die du heute abhakst, bleibt erledigt, auch wenn die Tagesordnung der nächsten Sitzung sie schon als offen führt.

## Wo du Aufgaben findest

- **Meine Aufgaben** und **Alle Aufgaben** (im Menü), filterbar nach Status, Zuständigen, Tag, Fälligkeit und Sitzungsart. „Alle Aufgaben“ zeigt die Zahl der offenen Aufgaben je Sitzungsart.
- Die Seite einer Aufgabe listet jedes Protokoll, in dem sie vorkommt, mit ihrem dortigen Status.
- Die Seitenleiste eines Protokolls listet dessen Aufgaben. Wer bearbeiten darf, kann die **offenen Aufgaben früherer Protokolle** derselben Sitzungsart unter einem Tagesordnungspunkt einfügen.
- Die Übersicht zeigt deine nächsten offenen Aufgaben.
- Ein **todos**-Block listet die Aufgaben früherer Protokolle, zum Beispiel in einer Tagesordnung:

````markdown
```todos
status: [open, waiting]
type: BM
tag: garten
```
````

`status`, `assignee`, `tag` und `type` (das Kürzel einer Sitzungsart) nehmen je einen Wert oder eine Liste. In einer PDF zeigt der Block, was beim Erzeugen der PDF gepasst hat.

## Interne Aufgaben

Eine Aufgabe, deren letztes Vorkommen in einem internen Teil steht, sehen nur Leserinnen und Leser der internen Teile dieses Protokolls. Eine öffentliche Aufgabe zeigt nie Text aus einem internen Teil. Eine Änderung, die außerhalb eines Protokolls gemacht wurde, solange die Aufgabe intern war, sehen ebenfalls nur diese Leserinnen und Leser.

**Erinnerungsmails und Kalendertermine werden nicht so gefiltert.** Alle Zuständigen erhalten den Text der Aufgabe, auch aus einem internen Teil und auch ohne Zugriff auf das Protokoll. Bedenke das, bevor du eine interne Aufgabe zuweist.

## Fristen im Kalender

Mit dem Kalender- und dem Personen-Plugin erscheint eine Aufgabe mit Fälligkeitsdatum als ganztägiger Termin in den Kalendern der zuständigen Personen, die ein Konto haben. Er wandert mit dem Fälligkeitsdatum und verschwindet, wenn die Aufgabe erledigt oder geschlossen ist. In deinen Einstellungen wählst du den Kalender dafür.

## Erinnerungen

Mit dem Personen-Plugin und einem eingerichteten Mailserver erhalten die Zuständigen Erinnerungsmails: eine Mail für alles, was zur selben Zeit ansteht. Voreingestellt sind ein Tag vor der Fälligkeit, der Fälligkeitstag, alle 7 Tage bei Überfälligkeit und 7 Tage nach dem Anlegen.

- Du kannst deine Erinnerungen in deinen Einstellungen abschalten. Administratorinnen und Administratoren können sie für eine Person oder eine Personengruppe abschalten.
- Jede Sitzungsart kann die Erinnerungen an ihre Aufgaben ein- oder ausschalten und eigene Tage verwenden, im Abschnitt **Erinnerungen an Aufgaben** auf der Seite der Sitzungsart. Was sie nicht selbst festlegt, folgt den Einstellungen der Instanz. Alle, die die Sitzungsart verwalten, können das ändern.

**Eine zusätzliche Erinnerung:** `remind` verschickt eine weitere Mail zu einer Zeit deiner Wahl: `remind="2027-04-01 12:00"`, ein Datum (zur üblichen Versandzeit) oder einen Abstand wie `+10h`, `+2d` oder `+1w`. Ein Abstand zählt ab dem Zeitpunkt, an dem das Protokoll erstmals zum Entwurf wird, nicht ab dem Tippen. Der Editor bietet an, ihn durch eine feste Zeit zu ersetzen. Ein bereits vergangener Zeitpunkt verschickt nichts.

## Ohne das Personen-Plugin

Aufgaben behalten Status, Daten, Tags und Verlauf, aber Zuständigkeiten sind abgeschaltet: keine „Meine Aufgaben“, keine Erinnerungen und keine Fristentermine. Die Namen bleiben im Text und gelten wieder, sobald das Plugin eingeschaltet ist.

## Einstellungen für die Administration

- **In ein neues Protokoll übernommen:** welche Status der Einfügebefehl mitnimmt.
- **Erinnerungen:** ein oder aus, die Tage vor der Fälligkeit, die Tage nach dem Anlegen, die Tage zwischen den Erinnerungen an eine überfällige Aufgabe und die Uhrzeit.
