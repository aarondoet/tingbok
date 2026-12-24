---
title: Berechtigungen
order: 20
audience: admin
---

# Berechtigungen

Was jemand in Tingbok darf, ergibt sich nur aus zwei Dingen: aus den Gruppen, die die Anmeldung deiner Organisation mitschickt, und aus den Zugriffslisten der Sitzungsarten. Es gibt keine Rollen, keine Rechte für einzelne Personen und keine eigenen Gruppen von Tingbok.

## Administratorinnen und Administratoren

Die Mitglieder einer bestimmten Gruppe, die der Betrieb in `OIDC_ADMIN_GROUP` festlegt, administrieren Tingbok. Sie dürfen alles, auch alle internen Teile lesen.

## Stufen einer Sitzungsart

Jede Sitzungsart hat vier Listen mit Gruppen. Eine Person hat die höchste Stufe, in der eine ihrer Gruppen steht, und jede Stufe enthält die niedrigeren.

| | Öffentlich | Intern | Redaktion | Verwalten |
| --- | --- | --- | --- | --- |
| Protokolle lesen (öffentliche Fassung) | ja | ja | ja | ja |
| Interne Teile, Verlauf, Autorschaft und interne Anhänge lesen | nein | ja | ja | ja |
| Protokolle anlegen und bearbeiten, Anhänge hochladen, Versionen wiederherstellen | nein | nein | ja | ja |
| Veröffentlichen, Aufnahme eines Protokolls in Suchmaschinen wählen | nein | nein | ja | ja |
| Einstellungen der Sitzungsart ändern | nein | nein | nein | ja |
| Veröffentlichung zurücknehmen, ein Protokoll löschen, gesperrte Tagesordnung ändern | nein | nein | nein | ja |

Ist die öffentliche Liste leer, haben alle Angemeldeten die Stufe „Öffentlich“. Wer bearbeiten darf, darf auch interne Teile lesen: Alle schreiben im selben Text, er lässt sich also nicht stückweise teilen.

## Nur für die Administration

Sitzungsarten anlegen und löschen, ihre Zugriffslisten, Plugins, API-Schlüssel, Webhooks, der Datenexport, PDF-Vorlagen, die Grenzen für Anhänge, die Einstellungen für Suchmaschinen, das Prüfprotokoll und die Seite mit den Berechtigungen.

## Ohne Anmeldung

Besucherinnen und Besucher sehen die öffentlichen Seiten veröffentlichter Protokolle, wenn die Sitzungsart das Lesen ohne Anmeldung erlaubt, und diese Dokumentation. Die Dokumentation nennt die Plugins, die hier aktiviert sind.

## Plugins

Plugins bringen eigene Berechtigungen mit, zum Beispiel für das Verwalten von Personen oder das Drucken, jede mit einer Regel, die das Plugin festlegt. Ihre Anleitungen beschreiben sie.

## API-Schlüssel

Ein API-Schlüssel hat keine Gruppen. Er darf genau das, was beim Anlegen angekreuzt wurde, und zwar bei jeder Sitzungsart. Siehe [API-Schlüssel](api-keys.md).

## Auf deiner Instanz nachsehen

**Administration > Berechtigungen** zeigt jede Berechtigung dieser Instanz mit ihrer Regel und dem, was sie einschließt, sowie die Gruppen, die Anmeldungen bisher geschickt haben. Die Seite zeigt nur an; die Regeln stehen im Code, und den Zugriff legst du in den Listen der Sitzungsarten fest.

Wenn jemand etwas nicht sieht:

1. Suche die Gruppe unter **Berechtigungen**. Fehlt sie, hat noch keine Anmeldung sie geschickt.
2. Vergleiche die Schreibweise mit der Zugriffsliste. `Vorstand` und `vorstand` sind zwei Gruppen.
3. Bitte die Person, sich neu anzumelden, wenn sich ihre Gruppen gerade geändert haben. Tingbok aktualisiert sie auch von selbst, standardmäßig innerhalb von etwa fünf Minuten, solange sie die App benutzt.
4. Hat jemand gar keine Gruppen, schickt die Anmeldung sie nicht mit. Dann prüft der Betrieb die Einstellungen des Identitätsanbieters.
