---
title: Personen
order: 10
audience: user
---

# Personen

Das Plugin **Personen** führt das Verzeichnis aller, die in einer Sitzung vorkommen können: Mitglieder, Gäste und Kontakte, dazu die **Personengruppen**, die andere Plugins für Erwähnungen, Anwesenheit und Mail verwenden. Es ist standardmäßig aktiv.

## Wer im Verzeichnis steht

- **Mitglieder** entstehen automatisch aus Benutzerkonten: bei der ersten Anmeldung und für alle vorhandenen Konten, wenn das Plugin aktiviert wird (ein Hintergrundjob; ein zweiter Lauf fügt nichts hinzu). Ein Mitglied folgt dem Konto: Name, E-Mail und Sprache werden aktualisiert, außer ein Admin hat das Feld von Hand geändert. Wird das Konto gelöscht, wird das Mitglied archiviert.
- **Gäste** und **Kontakte** legt man von Hand auf der Seite Personen an. Ein Gast nimmt ohne Konto teil; ein Kontakt muss nur erreichbar sein.
- Jede Person hat eine Kennung wie `P-17`. Ein **Handle** ist optional, gilt eindeutig für Personen und Gruppen und **lässt sich nicht ändern**; für ein anderes Handle archiviert man die Person und legt eine neue an.

## Was du tun kannst (Berechtigung „Personen und Personengruppen verwalten“)

Auf den Seiten **Personen** und **Gruppen** in der Navigation pflegen Admins und alle mit der Berechtigung `builtin:people.manage` das Verzeichnis. Alle anderen angemeldeten Benutzer können auf der Seite **Personen** nachschlagen: Namen, Handles, Arten und Gruppen sowie die Felder, die ein Plugin für alle öffnet. E-Mail-Adressen, Notizen und Sprachen sehen sie nie, und sie können nichts ändern, importieren oder exportieren.

- **Archivieren** blendet eine Person aus Vorschlägen, Mail und aktiven Gruppenmitgliedern aus; Dokumente, die sie erwähnen, lösen weiter auf. Ein anderes Plugin kann das Archivieren verweigern (etwa wenn die Person noch offene Aufgaben hat); der Dialog zeigt dann die Gründe und erlaubt, trotzdem mit einer protokollierten Begründung zu archivieren. Dasselbe gilt für das Zusammenführen und das Vergessen. **Wiederherstellen** bringt die Person und ihre Gruppenmitgliedschaften zurück.
- **Zusammenführen** vereint zwei Einträge derselben Person: Der erste verweist auf den zweiten, der alle Verweise behält. Dabei wird kein Dokument umgeschrieben; es lässt sich nicht rückgängig machen.
- **Mit Konto verknüpfen** macht aus einem Gast oder Kontakt das Mitglied eines Kontos. Kennung und Verlauf bleiben.
- **Vergessen** entfernt E-Mail, Notiz, Sprache und die Felder von Plugins und ersetzt den Namen durch die Kennung. Das lässt sich nicht rückgängig machen und verlangt die Eingabe des Namens.

Zusammenführen, Verknüpfen und Vergessen werden protokolliert und müssen bestätigt werden.

## Von Plugins ergänzte Felder

Ein Plugin kann Personen um Felder ergänzen, zum Beispiel um eine Telefonnummer. Sie stehen auf der Karte der Person und werden mit **Bearbeiten** geändert. Nur wer die Personen verwaltet, sieht ein solches Feld, außer das Plugin öffnet es für alle, die das Verzeichnis lesen dürfen.

Die Werte speichert das Plugin. Solange es ausgeschaltet ist, fehlen die Felder auf der Karte, in den CSV-Dateien und im Export der Daten einer Person. Werden zwei Personen zusammengeführt, behält die verbleibende ihre eigenen Werte und bekommt die der anderen, wo sie keine hat. Das dauert einen Moment, ebenso das Entfernen der Werte einer vergessenen Person; ein ausgeschaltetes Plugin holt es nach, wenn es wieder aktiviert wird.

## Daten einer Person exportieren

Jede Person kann von dir wissen wollen, was über sie gespeichert ist, zum Beispiel nach der DSGVO. **Daten exportieren** auf der Karte der Person lädt eine ZIP-Datei herunter, die du weitergeben kannst:

- `summary.md` zeigt die Daten in der Sprache der Person: der auf der Karte, sonst der ihres Kontos, sonst deiner.
- Der Ordner `data` enthält dieselben Einträge vollständig als JSON-Dateien, eine je Art von Daten.
- `manifest.json` nennt die Arten von Daten und die Zahl ihrer Einträge.

Der Export sammelt, was Tingbok und seine Plugins über die Person, über alle in sie zusammengeführten Personen und über deren Konten speichern: den Eintrag im Verzeichnis, Mitgliedschaften in Gruppen, Aufgaben, Anträge, Anwesenheit, Mails, das Konto mit Einstellungen, Gruppen und Sitzungen, Kalenderkonten, Druckaufträge und Einträge im Audit-Protokoll. Passwörter und andere Geheimnisse sind nie enthalten.

**Sieh die Datei durch, bevor du sie weitergibst.**

- **Andere Personen** werden entfernt: Eine Gruppe zeigt nur die Mitgliedschaft dieser Person, eine Aufgabe unter den Zuständigen nur diese Person. Die Übersicht nennt die Zahl der entfernten Angaben. Freitexte wie eine Notiz oder der Text einer Aufgabe bleiben unverändert und können weiterhin andere nennen.
- **Interne Texte** sind nur enthalten, wenn du sie selbst lesen darfst. Sonst steht der Eintrag ohne seinen Text da, und die Übersicht nennt die Zahl der ausgelassenen Texte. Soll die Person alles bekommen, lass jemanden exportieren, der sie lesen darf.
- **Ein Plugin, das seine Daten nicht exportieren kann**, steht in der Übersicht unter „Nicht enthalten“.

Der Export enthält nicht: den Text von Protokollen und wer welchen Teil geschrieben hat (auch namentliche Abstimmungen), die Termine verbundener Kalender und die Auswahl für einen Kalender-Feed, API-Schlüssel, den Text von Mails (Betreff, Adresse und Status sind enthalten), Mails an eine Adresse, die nicht mit der Person verknüpft ist, sowie Kopien in Kalendern und Backups.

Eine vergessene Person lässt sich nicht exportieren. Es läuft immer nur ein Export. Jeder steht im Audit-Protokoll; die Datei selbst bleibt nicht auf dem Server.

## Gruppen

Eine Gruppe hat ein Handle, einen Namen, eine optionale Beschreibung und Mitglieder mit optionaler **Rolle** (zum Beispiel `chair`). Gruppen enthalten nur Personen, keine anderen Gruppen. Eine Gruppe lässt sich zu ihren Mitgliedern auflösen, wahlweise nach Rolle gefiltert, ohne Doppelte und ohne zusammengeführte Personen.

Ein Mitglied kann außerdem ein **Stimmgewicht** haben: eine ganze Zahl von 1 bis 1.000.000, für Anteile oder mehrere Stimmen (125/1000 als 125 eingeben). Leer bedeutet 1. Anwesenheit und Anträge nutzen die Gewichte der Gruppe der erwarteten Mitglieder einer Sitzungsart für gewichtete Abstimmungsarten.

## Import und Export (CSV)

Unten auf den Seiten **Personen** und **Gruppen** kannst du das Verzeichnis als CSV-Datei exportieren und eine solche Datei importieren. Das Wählen einer Datei prüft sie nur: Eine Vorschau zeigt für jede Zeile, ob sie neu ist, etwas ändert, übersprungen wird oder einen Fehler hat. Gespeichert wird erst, wenn du **Importieren** drückst. Zeilen mit Fehlern werden ausgelassen, die übrigen importiert. Dieselbe Datei noch einmal zu importieren, ändert nichts.

Die erste Zeile enthält die Spaltennamen in beliebiger Reihenfolge. Der Import liest Kommas, Semikolons und Tabulatoren als Trennzeichen und die Kodierungen UTF-8, UTF-16 (mit Byte Order Mark) und Windows-1252, also das, was Excel und LibreOffice speichern. Eine Datei hat höchstens 2000 Zeilen und 256 KB; teile eine größere auf.

**Personen:** `handle` (Kürzel), `name`, `kind` (`member` für Mitglied, `guest` für Gast oder `contact` für Kontakt; leer bedeutet bei einer neuen Person Gast), `email`, `locale` (Sprache), `note` (Notiz), `reminders` (Erinnerungen, `yes` oder `no`) und `archived` (archiviert). Auch jedes von einem Plugin ergänzte Feld hat eine Spalte, zum Beispiel `example:phone/phone`; die Namen zeigt eine exportierte Datei.

- Eine Zeile betrifft die Person mit ihrem **Kürzel**, sonst die mit ihrer **E-Mail**. Eine Zeile ohne beides wird über den **genauen Namen** (und die Art, falls angegeben) zugeordnet. Passen mehrere Personen, ist die Zeile ein Fehler; ergänze ein Kürzel oder eine E-Mail.
- **Eine leere Zelle oder eine fehlende Spalte lässt den gespeicherten Wert stehen.** Um ein Feld zu leeren, bearbeite die Person.
- Ein neues **Mitglied** braucht die E-Mail eines vorhandenen Kontos. Geänderte Namen, E-Mails oder Sprachen eines Mitglieds gelten als von Hand bearbeitet, das Konto aktualisiert das Feld also nicht mehr.
- Der Import ändert nie ein Kürzel oder eine Art und archiviert oder entfernt niemanden und stellt niemanden wieder her. Archivierte und vergessene Personen sowie als `archived` markierte Zeilen werden übersprungen. Eine Zeile zu einer zusammengeführten Person gilt für die Person, mit der sie zusammengeführt wurde.

**Mitgliedschaften:** `group` (das Kürzel der Gruppe), `group_name` (Name der Gruppe), `handle`, `email`, `name`, `role` (Rolle) und `weight` (Stimmgewicht), eine Zeile je Gruppe und Person.

- Die Person muss bereits vorhanden sein, importiere also zuerst die Personen. Sie wird auf dieselbe Weise gefunden.
- Mitglieder werden ergänzt oder bekommen die neue Rolle und das neue Stimmgewicht. **Niemand wird entfernt.** Eine Gruppe, die es nicht gibt, wird angelegt und braucht in einer ihrer Zeilen einen `group_name`; der Name einer vorhandenen Gruppe wird nicht geändert.

Der Export hat dieselben Spalten. Vergessene Personen und archivierte Gruppen fehlen darin. Eine Zelle, die eine Tabellenkalkulation als Formel ausführen würde, beginnt mit einem Apostroph, den der Import wieder entfernt. Importe und Exporte stehen im Audit-Protokoll. Eine exportierte Datei enthält E-Mail-Adressen und Notizen; bewahre sie so sicher auf wie das Verzeichnis selbst.

## Einstellungen

- **Für jedes Konto ein Mitglied anlegen** (`autoCreatePeople`, standardmäßig an).
- **Gäste in Auswahllisten und Erwähnungen vorschlagen** (`showGuestsInSuggestions`, standardmäßig an).

Andere Plugins können eine Gruppe als Einstellung verwenden: Eine Texteinstellung mit dem Widget `people-group` zeigt eine Gruppenauswahl.

## Im Datenexport

Der Datenexport der Verwaltung enthält die Datenbestände `people` (mit den von Plugins ergänzten Feldern) und `groups` (mit Mitgliedern, Rollen und Stimmgewichten). Das Alter einer Person oder Gruppe zählt ab der Archivierung, oder ab dem Anlegen, solange sie verwendet wird.
