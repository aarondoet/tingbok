---
title: Meldungen und ihre Ignorierung
order: 50
audience: user
---

# Meldungen und ihre Ignorierung

Während du schreibst, prüft Tingbok das Protokoll und meldet, was es findet: ein fehlendes Datum, eine unbekannte Markierung, einen Namen, den niemand kennt, eine relative Erinnerung, die ab dem Moment zählt, in dem das Protokoll ein Entwurf wurde. Jede Meldung hat eine Stufe, eine Regel und eine Stelle im Text. Die Editoren zeigen sie als Markierungen im visuellen Editor und im Problemfeld des Quelltext-Editors; der Veröffentlichungsdialog listet die auf, die das Veröffentlichen blockieren.

## Stufen

| Stufe | Blockiert die Veröffentlichung | Kann ignoriert werden |
| --- | --- | --- |
| Hinweis | nein | ja |
| Warnung | nein | ja |
| Fehler | ja, außer er wird ignoriert | ja, mit einer Begründung |
| Kritisch | ja | nein |

Ein kritisches Problem musst du im Text beheben. Jede andere Stufe kannst du ignorieren, wenn der Text stimmt und die Prüfung nicht zutrifft: siehe unten [Eine Meldung ignorieren](#eine-meldung-ignorieren).

## Schnellkorrekturen

Viele Meldungen bieten Schnellkorrekturen an. Öffne die Meldung (die Markierung im visuellen Editor, ein Eintrag des Problemfelds oder des Veröffentlichungsdialogs) und wähle eine der Korrekturen, die zuerst aufgeführt sind. Eine Korrektur ändert nur den Text, auf den sie sich bezieht, ist ein Schritt für das Rückgängig und sagt dir, was sie getan hat („Behoben: …“). Tingbok prüft vor dem Anwenden erneut: Hat sich das Problem bereits geändert, wird nichts geschrieben, und das Menü sagt es dir. Zeitabhängige Korrekturen, etwa eine relative Datumsangabe in ein festes Datum zu verwandeln, werden mit der Zeit deines Klicks angeboten und jede Minute erneut geprüft.

Schnellkorrekturen werden nur Personen angeboten, die das Protokoll bearbeiten dürfen. Die Regeln und ihre Korrekturen sind:

- **Unbekannte Markierung** (`core/unknown-flag`): ersetzt die Markierung durch eine ähnliche bekannte, etwa `intern` für `interm`.
- **Unbekannter Schlüssel** (`core/unknown-key`): benennt einen Kopfdaten-Schlüssel in einen ähnlichen bekannten Schlüssel um, im Protokoll oder in einem Block.
- **Unbekannter Block** (`core/unknown-block`): ersetzt den Namen eines Codeblocks durch einen ähnlichen Blocktyp.
- **Bildanhang** (`core/image-attachment`): ersetzt einen unbekannten Bildnamen durch einen ähnlichen öffentlichen Anhang des Protokolls.
- **Datum** (`core/schema-invalid`): verwandelt eine relative Datumsangabe in das feste Datum, für das sie im Moment des Klicks steht, und eine Uhrzeit in Datum und Uhrzeit oder umgekehrt, wo das Feld es erlaubt.
- **Relative Erinnerung** (`core/reminder-relative`): verwandelt eine relative Erinnerung in ein festes Datum und eine feste Uhrzeit. Die Zeit wird ab dem Moment gezählt, in dem das Protokoll ein Entwurf wurde, oder ab jetzt, solange es noch keinen Entwurf hat.
- **Verschachtelung** (`core/nesting`): verschiebt einen Block oder eine Aufgabenzeile aus dem Block, der sie nicht zulässt, direkt hinter diesen Block oder, bei einer Aufgabenzeile in einer Liste, hinter die ganze Liste. Eine Verschiebung wird für tiefere Überschriften nur angeboten, wenn der neue Ort eindeutig ist; für einen Tagesordnungspunkt (eine Überschrift der Ebene 2) wird keine angeboten.
- **Unbekannter Status** (`core/unknown-status`): schreibt einen der registrierten Status anstelle eines unbekannten Kontrollkästchen-Zeichens.
- **Nicht aufgelöste Erwähnung** (`core/unresolved-mention`): ersetzt einen Namen durch ein ähnliches Kürzel aus dem Personenverzeichnis. Archivierte Personen werden nicht angeboten.
- **Unbekannte Kategorie** (`core/unknown-category`): ersetzt eine Kategorie durch eine, die der Sitzungstyp definiert.
- **Unbekannter Antragsteller** (`core/unknown-proposer`): ersetzt einen Antragsteller durch eine passende Person, zuerst die Teilnehmenden.

Andere Regeln zeigen, was nicht stimmt, und bieten keine Korrektur an, weil der richtige Text von den beteiligten Personen oder Fakten abhängt.

## Eine Meldung ignorieren

Manchmal soll eine Meldung zu Recht da sein, du möchtest das Protokoll aber trotzdem veröffentlichen, oder du weißt, dass die Prüfung hier nicht gilt. Jede Stufe außer „kritisch“ kann ignoriert werden. Die Editoren bieten diese Aktionen im Menü einer Meldung an:

- **Diese Stelle ignorieren** schreibt die Ignorierung neben den Text, auf den sie sich bezieht, als Kommentar für die Stelle (siehe unten).
- **In diesem Tagesordnungspunkt ignorieren** gilt für den ganzen Tagesordnungspunkt (eine Überschrift der Ebene 2 und alles darunter bis zur nächsten Überschrift der Ebene 2) oder für einen Listenpunkt mit seinen Unterpunkten.
- **In diesem Block ignorieren** gilt für einen eigenen Block, in seinen Kopfdaten. Sie ist die einzige Aktion, die Text innerhalb eines Blocks mit Rohtext (etwa Code) erreicht.
- **Ignorieren aufheben** nimmt eine Ignorierung wieder weg. Jede Aktion ist ein Schritt für das Rückgängig.

Ein Fehler kann nur mit einer Begründung ignoriert werden. Die Schaltfläche heißt dann im Veröffentlichungsdialog „Ignorieren und Veröffentlichen erlauben“. Eine Begründung ist öffentlicher Text: Jeder, der das Protokoll lesen kann, kann sie lesen, außer sie steht in einem internen Teil, den nur Personen mit internem Zugriff lesen können. Ein kritisches Problem kann gar nicht ignoriert werden.

Ignorierungen sind Teil des Textes und daher genauso sichtbar und dauerhaft wie das Protokoll selbst. Wer das Protokoll bearbeiten darf, kann eine Ignorierung hinzufügen oder entfernen, und sie wirkt sofort. Verwende sie, um eine Entscheidung festzuhalten, nicht um ein Problem vor deinen Kolleginnen und Kollegen zu verbergen.

### Die drei Formen

Tingbok schreibt eine Ignorierung in einer von drei Formen. Die Editoren wählen die Form für dich; du kannst eine Ignorierung auch selbst schreiben.

**1. Ein Kommentar an der Stelle** am Ende der Zeile, in der die Meldung beginnt:

```md
Der Vorstand besuchte das neue Büro. ![](office.jpg) <!-- lint-ignore core/image-alt -->
- [ ] Maxi wegen der Halle anrufen {#T-31} <!-- lint-ignore core/unresolved-mention reason="externer Kontakt, noch kein Kürzel" -->
```

Mehrere Regel-IDs werden durch Kommas ohne Leerzeichen getrennt. Die Begründung ist für eine Warnung oder einen Hinweis optional und für einen Fehler erforderlich. In YAML-Kopfdaten steht derselbe Kommentar nach `#` am Ende der Zeile: `date: 2026-11-14   # lint-ignore core/unknown-key reason="..."`.

**2. Ein Bereichsattribut** an einer Überschrift, einem Listenpunkt oder einer Aufgabenzeile:

```md
## Gäste-Runde {lint-ignore=core/unresolved-mention,core/proposer-absent reason="Gäste haben kein Kürzel"}

- Fotos von der Sommerfeier {lint-ignore=core/image-alt}
```

Eine Überschrift gilt bis zur nächsten Überschrift derselben oder einer höheren Ebene. Ein Listenpunkt oder eine Aufgabenzeile gilt für sich selbst und ihre Unterpunkte.

**3. Ein Kopfdaten-Schlüssel eines Blocks** für Meldungen in einem Block mit Rohtext, in dem Kommentare nicht gelesen werden:

````md
```flowchart
---
lint-ignore:
  - rule: acme:flowchart/unreachable-node
    reason: absichtlich für den alten Ablauf gezeichnet
---
start -> draft
orphan
```
````

Der Schlüssel gilt für den ganzen Block.

### Warum es keine anderen Formen gibt

Tingbok kennt keinen Kommentar „die nächste Zeile ignorieren“ und keinen Bereich „hier beginnen zu ignorieren … hier aufhören“. Eine Kommentarzeile zwischen zwei Listenpunkten kann die Liste beenden oder am falschen Punkt hängen, daher könnte das Einfügen die Struktur des Dokuments ändern. Ein Bereich wird von zwei getrennten Zeilen begrenzt, die Bearbeitungen, das Umsortieren der Tagesordnung oder Kopieren und Einfügen trennen können: Eine verlorene Endmarkierung würde stillschweigend das restliche Protokoll erfassen. Jede Form oben ist an genau eine Zeile, einen Listenpunkt oder einen Block gebunden, sodass sie immer das bedeutet, was sie sagt.

### Ignorierungen sind kein Sicherheitsmechanismus

Eine Ignorierung blendet nur eine Warnung aus. Sie ist Text im Protokoll, keine Berechtigung: Sie verbirgt keinen Inhalt vor irgendjemandem, und sie hindert niemanden daran, das Protokoll zu lesen. Begründungen sind öffentlicher Text, außer in internen Teilen. Wenn eine Regel für deine Sitzungsart falsch ist, bitte eine Administratorin oder einen Administrator, die Sitzungsart zu ändern, statt die Regel überall zu ignorieren.

Wo eine Meldung über die API abrufbar ist, gibt sie an, ob eine Ignorierung gilt und welche Begründung sie hat. Siehe die API-Dokumentation zum Meldungs-Endpunkt.

## Regeln

Jede Kernregel ist unten mit ihrer Stufe, ihrem Geltungsbereich, ihrer Meldung und der Angabe aufgeführt, ob sie Schnellkorrekturen anbietet. Plugins ergänzen eigene Regeln; die der hier aktivierten Plugins folgen nach den Regeln des Kerns.

<!-- rules:begin (generated by npm run docs:rules; do not edit) -->

Jede Kernregel hat eine Überschrift mit ihrer ID. Der Hilfelink einer Meldung öffnet die Überschrift ihrer Regel.

### core/schema-invalid

- **Stufe:** Fehler; blockiert die Veröffentlichung, außer sie wird mit einer Begründung ignoriert.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Die Kopfdaten oder Attribute entsprechen nicht dem Schema des Blocktyps.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/date-missing

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Das Protokoll hat kein Datum.
- **Schnellkorrektur:** nein.

### core/date-ambiguous

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Ein anderes Protokoll dieses Typs hat dasselbe Datum und dieselbe Uhrzeit, daher ist die Reihenfolge unklar.
- **Schnellkorrektur:** nein.

### core/duplicate-id

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese ID wird in diesem Protokoll mehr als einmal verwendet.
- **Schnellkorrektur:** nein.

### core/body-not-allowed

- **Stufe:** Fehler; blockiert die Veröffentlichung, außer sie wird mit einer Begründung ignoriert.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dieser Blocktyp hat keinen Textkörper.
- **Schnellkorrektur:** nein.

### core/lint-crashed

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Die Prüfung `{$check}` des Plugins `{$plugin}` ist beim Prüfen dieses Textes fehlgeschlagen, daher fehlen ihre Ergebnisse.
- **Schnellkorrektur:** nein.

### core/unknown-block

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Der Blocktyp `{$lang}` ist nicht bekannt. Sein Inhalt bleibt als Code erhalten und verhindert die Veröffentlichung.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/nesting

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** `{$inner}` darf nicht in `{$outer}` stehen.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/external-image

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Dieses Bild ist kein Anhang dieses Protokolls. Hänge die Datei stattdessen dem Protokoll an.
- **Schnellkorrektur:** nein.

### core/image-attachment

- **Stufe:** Kritisch; blockiert die Veröffentlichung immer und kann nicht ignoriert werden.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Dieses Bild verweist nicht auf einen verwendbaren Anhang dieses Protokolls.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/image-alt

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Diesem Bild fehlt der Alternativtext.
- **Schnellkorrektur:** nein.

### core/unknown-id

- **Stufe:** Fehler; blockiert die Veröffentlichung, außer sie wird mit einer Begründung ignoriert.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese ID kommt vorher nicht vor. Sie wurde vielleicht von woanders kopiert.
- **Schnellkorrektur:** nein.

### core/unresolved-mention

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Kein Anbieter kennt diesen Namen.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/ambiguous-mention

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Zwei Anbieter gleicher Priorität beanspruchen diesen Namen.
- **Schnellkorrektur:** nein.

### core/archived-reference

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dies verweist auf eine archivierte Person oder Personengruppe.
- **Schnellkorrektur:** nein.

### core/assignees-without-people

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Zuständige brauchen das Personen-Plugin, das deaktiviert ist. Der Wert bleibt erhalten.
- **Schnellkorrektur:** nein.

### core/vote-unknown-name

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dieser Name steht nicht auf der Anwesenheitsliste.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/guest-vote

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Gäste stimmen nicht ab, daher zählt diese Stimme nicht.
- **Schnellkorrektur:** nein.

### core/majority-placeholder-not-allowed

- **Stufe:** Fehler; blockiert die Veröffentlichung, außer sie wird mit einer Begründung ignoriert.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Der Mehrheitsplatzhalter M ist hier nicht erlaubt.
- **Schnellkorrektur:** nein.

### core/majority-not-evaluable

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Der Mehrheitsplatzhalter M kann nicht ausgewertet werden.
- **Schnellkorrektur:** nein.

### core/unknown-category

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Diese Kategorie ist nicht definiert.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/unknown-proposer

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Keine Person passt zu diesem Antragsteller, oder mehr als eine.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/proposer-absent

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dieser Antragsteller steht nicht auf der Anwesenheitsliste. Der Antrag kann trotzdem schriftlich eingereicht worden sein.
- **Schnellkorrektur:** nein.

### core/reminder-relative

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Eine relative Erinnerung zählt ab dem Zeitpunkt, zu dem das Protokoll ein Entwurf wird, nicht ab jetzt.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/reminder-in-past

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Diese Erinnerung liegt in der Vergangenheit und wird übersprungen.
- **Schnellkorrektur:** nein.

### core/unknown-key

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Nichts verwendet den Kopfdaten-Schlüssel `{$key}`.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/internal-title

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dieser interne Teil hat keinen öffentlichen Titel.
- **Schnellkorrektur:** nein.

### core/redundant-internal

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese interne Markierung ist innerhalb eines internen Teils überflüssig.
- **Schnellkorrektur:** nein.

### core/unknown-flag

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Die Markierung `{$flag}` ist nicht bekannt. Vielleicht ist intern gemeint.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/unknown-status

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Das Kontrollkästchen-Zeichen `{$char}` ist nicht bekannt. Stattdessen wird das Attribut status verwendet.
- **Schnellkorrektur:** ja, siehe die Schnellkorrekturen oben.

### core/malformed-attributes

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** einen Block der Tagesordnung.
- **Meldung:** Dieser Attributblock ist fehlerhaft, daher bleibt der Text der Zeile unverändert.
- **Schnellkorrektur:** nein.

### core/status-reopened

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Dieser Status geht auf einen früheren Zustand zurück, der Punkt ist daher wieder offen.
- **Schnellkorrektur:** nein.

### core/id-body-changed

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese ID steht bei einem sehr anderen Text. Sie ist vielleicht die Kopie eines anderen Punkts.
- **Schnellkorrektur:** nein.

### core/malformed-suppression

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese Unterdrückung kann nicht gelesen werden und hat daher keine Wirkung.
- **Schnellkorrektur:** nein.

### core/unknown-rule-id

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Die Unterdrückung nennt die Regel `{$ruleId}`, die es nicht gibt.
- **Schnellkorrektur:** nein.

### core/unsuppressible

- **Stufe:** Warnung; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese Unterdrückung nennt eine kritische Regel, die sich nicht ignorieren lässt.
- **Schnellkorrektur:** nein.

### core/unused-suppression

- **Stufe:** Hinweis; blockiert die Veröffentlichung nicht.
- **Gilt für:** das ganze Protokoll.
- **Meldung:** Diese Unterdrückung trifft auf keine Meldung zu.
- **Schnellkorrektur:** nein.

<!-- rules:end -->

## Regeln der Plugins

<!-- generated:plugin-rules -->
