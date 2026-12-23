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

Die Seiten **Personen** und **Gruppen** in der Navigation sind für Admins und alle mit der Berechtigung `builtin:people.manage`. Alle angemeldeten Benutzer können in anderen Plugins Personen und Gruppen auswählen und sehen Namen und Handles, nie E-Mail-Adressen oder Notizen.

- **Archivieren** blendet eine Person aus Vorschlägen, Mail und aktiven Gruppenmitgliedern aus; Dokumente, die sie erwähnen, lösen weiter auf. Ein anderes Plugin kann das Archivieren verweigern (etwa wenn die Person noch offene Aufgaben hat); der Dialog zeigt dann die Gründe und erlaubt, trotzdem mit einer protokollierten Begründung zu archivieren. **Wiederherstellen** bringt die Person und ihre Gruppenmitgliedschaften zurück.
- **Zusammenführen** vereint zwei Einträge derselben Person: Der erste verweist auf den zweiten, der alle Verweise behält. Dabei wird kein Dokument umgeschrieben; es lässt sich nicht rückgängig machen.
- **Mit Konto verknüpfen** macht aus einem Gast oder Kontakt das Mitglied eines Kontos. Kennung und Verlauf bleiben.
- **Vergessen** entfernt E-Mail, Notiz und Sprache und ersetzt den Namen durch die Kennung. Das lässt sich nicht rückgängig machen und verlangt die Eingabe des Namens.

Zusammenführen, Verknüpfen und Vergessen werden protokolliert und müssen bestätigt werden.

## Gruppen

Eine Gruppe hat ein Handle, einen Namen, eine optionale Beschreibung und Mitglieder mit optionaler **Rolle** (zum Beispiel `chair`). Gruppen enthalten nur Personen, keine anderen Gruppen. Eine Gruppe lässt sich zu ihren Mitgliedern auflösen, wahlweise nach Rolle gefiltert, ohne Doppelte und ohne zusammengeführte Personen.

Ein Mitglied kann außerdem ein **Stimmgewicht** haben: eine ganze Zahl von 1 bis 1.000.000, für Anteile oder mehrere Stimmen (125/1000 als 125 eingeben). Leer bedeutet 1. Anwesenheit und Anträge nutzen die Gewichte der Gruppe der erwarteten Mitglieder einer Sitzungsart für gewichtete Abstimmungsarten.

## Einstellungen

- **Für jedes Konto ein Mitglied anlegen** (`autoCreatePeople`, standardmäßig an).
- **Gäste in Auswahllisten und Erwähnungen vorschlagen** (`showGuestsInSuggestions`, standardmäßig an).

Andere Plugins können eine Gruppe als Einstellung verwenden: Eine Texteinstellung mit dem Widget `people-group` zeigt eine Gruppenauswahl.

## Im Datenexport

Der Datenexport der Verwaltung enthält die Datenbestände `people` und `groups` (mit Mitgliedern, Rollen und Stimmgewichten). Das Alter einer Person oder Gruppe zählt ab der Archivierung, oder ab dem Anlegen, solange sie verwendet wird.
