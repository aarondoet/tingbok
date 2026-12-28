---
title: Datenexport
order: 55
audience: admin
---

# Datenexport

Tingbok gibt seine Daten in offenen Formaten heraus: ein einzelnes Protokoll als ZIP-Datei oder alles, was die Instanz enthält. Damit kannst du die Daten mit anderer Software lesen, ein Archiv anlegen oder umziehen. Ein Ersatz für Backups ist das nicht: Um eine Instanz wiederherzustellen, sicherst du die Datenbank und den Dateispeicher.

## Das ZIP eines Protokolls

Die Seite eines Protokolls bietet **ZIP herunterladen (öffentliche Fassung)** allen an, die das Protokoll lesen dürfen, und **ZIP herunterladen (interne Fassung)** denen, die interne Teile lesen dürfen. Die REST-API liefert dieselben Dateien, siehe [REST-API](rest-api.md). Das ZIP enthält:

- `protocol.public.md` oder `protocol.internal.md`: den Text als Markdown.
- `attachments/`: die Anhänge. In der öffentlichen Fassung sind es nur die öffentlichen.
- `manifest.json`: das Format und seine Version, ID, Status, Datum und Sitzungsart des Protokolls und zu jedem Anhang Name, Zugriffsstufe, Typ, Größe und SHA-256-Prüfsumme. Benutzer werden nicht genannt, und die öffentliche Fassung verrät nicht, dass es interne Anhänge gibt.

## Alle Daten exportieren

Administratoren finden den **Datenexport** im Verwaltungsbereich. **Export erstellen** startet den Export im Hintergrund; bei einer großen Instanz kann das eine Weile dauern. Lade die Seite neu, um den Status zu sehen. Es kann immer nur ein Export warten oder laufen.

Ein fertiger Export lässt sich **einmal** herunterladen, von jedem Administrator, innerhalb von **24 Stunden**. Sobald die ganze Datei gesendet wurde oder die Zeit abgelaufen ist, wird sie auf dem Server gelöscht. Bricht die Verbindung ab, kannst du den Download erneut starten: sofort, oder nach etwa fünf Minuten, falls der Server den Abbruch nicht bemerkt hat. Hat dein Browser die Datei ganz am Ende verloren, erstelle einen neuen Export.

Das Prüfprotokoll hält fest, wer einen Export angefordert hat, wer einen Download gestartet hat und wann er vollständig war.

> Die Datei enthält interne Texte und personenbezogene Daten in lesbarer Form. Bewahre sie sicher auf und lösche sie, wenn du sie nicht mehr brauchst.

## Was der Export enthält

- `manifest.json`: das Format (`tingbok-instance`), seine Version, den Zeitpunkt, die Version der App, die Liste der Datenbestände mit der Zahl ihrer Einträge, die Zahl der Protokolle und `missingFiles`, die Dateien, die im Speicher fehlten.
- `protocols/<name>/`: einen Ordner für jedes Protokoll in jedem Status, aufgebaut wie das ZIP eines Protokolls, mit beiden Texten und allen Anhängen.
- `data/core/`: Sitzungsarten mit ihren Zugriffslisten, die Metadaten der Protokolle, Benutzerkonten, PDF-Vorlagen, die Einstellungen der Instanz und die der Plugins.
- `data/<plugin>/`: die Daten der laufenden Plugins, zum Beispiel Personen, Gruppen, geplante Sitzungen und Genehmigungen von Protokollen.
- `files/`: Bilder und Schriften, die Einstellungen und Vorlagen verwenden, benannt nach ihrer ID.

Die Dateien in `data` sind JSON Lines: ein Eintrag je Zeile, mit `id`, `at` (dem Zeitpunkt, ab dem sein Alter zählt), `owners` und `data`. Jeder Datenbestand hat im Manifest eine `schemaVersion`, die steigt, wenn sich der Aufbau seiner Einträge ändert. `formatVersion` steigt nur, wenn ein älteres Programm die Dateien falsch lesen würde.

Änderungen, die während des Exports geschehen, sind darin enthalten oder auch nicht.

## Was fehlt

- Passwörter, Tokens, Schlüssel und andere Geheimnisse, Sitzungen im Browser, API-Schlüssel, Webhook-Endpunkte und Kalenderkonten. Zu einer geheimen Einstellung eines Plugins sagt der Export nur, dass sie gesetzt ist.
- Daten, die Tingbok aus dem Text der Protokolle aufbaut, etwa Aufgaben, Anträge, Anwesenheit und der Suchindex. Sie stehen im Text.
- Die Aufzeichnungen (Prüfprotokoll, Mail und Druck) und die früheren Fassungen von Protokollen und PDF-Vorlagen.
- Die Daten ausgeschalteter Plugins.

## Einen Export importieren

Mit dem offiziellen Plugin **Import** (`tingbok:import`) holen Administratoren die Protokolle eines Exports in eine andere Instanz. Es nimmt die Protokolle und ihre Anhänge, nicht die übrigen Daten.

## Für Betreiber

- Die Instanz, die den Export erstellt, schreibt die Datei zuerst in ihr temporäres Verzeichnis (`TMPDIR`, meist `/tmp`). Dort muss Platz für die ganze Datei sein.
- In einen S3-Bucket werden große Dateien in Teilen hochgeladen. Lege eine Lebenszyklusregel an, die unvollständige mehrteilige Uploads nach einem Tag abbricht: Ein durch einen Absturz abgebrochener Upload hinterlässt Teile, die keine Liste zeigt.
- Ein Export über 4 GB verwendet das Format ZIP64. Aktuelle Programme lesen es. Lehnt ein eingebautes Archivprogramm die Datei ab, probiere ein anderes, zum Beispiel 7-Zip.
