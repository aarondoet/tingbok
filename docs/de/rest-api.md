---
title: Die REST-API
order: 10
audience: developer
---

# Die REST-API

Die Instanz bietet unter `/api/v1` eine REST-API. Ihre Operationen, deren Berechtigungen und Schemas stehen auf der [Seite der Operationen](/docs/api) und im OpenAPI-3.1-Dokument unter `/api/v1/openapi.json`. Diese Seite erklärt, wie man sie aufruft.

## Die API aufrufen

- **Schlüssel.** Die Administration legt einen API-Schlüssel mit den Berechtigungen an, die er haben soll (siehe [API-Schlüssel](api-keys.md)). Sende ihn als `Authorization: Bearer <Schlüssel>`. Ein Schlüssel hat genau seine Berechtigungen, und zwar bei jeder Sitzungsart.
- **Anmeldungen.** Wer angemeldet ist, kann mit dem Sitzungscookie über die API lesen. Es gelten die eigenen Berechtigungen.
- **Ohne Anmeldung.** Ohne beides ist eine Anfrage anonym: Sie sieht nur, was für Besucherinnen und Besucher offen ist (veröffentlichte Protokolle von Sitzungsarten, die das Lesen ohne Anmeldung erlauben).

## Was sich lesen lässt

Sitzungsarten, Protokolle mit Filtern und Seiten, und zu jedem Protokoll Text, Tagesordnung, Anhänge samt Dateien, gespeicherte Versionen, Autorschaft und Meldungen. Schlüssel mit der Berechtigung `core:audit.read` lesen auch das Prüfprotokoll. Plugins ergänzen eigene Routen unter `/api/v1/plugins/<namespace>/<name>/`.

## Text eines Protokolls

`GET /api/v1/protocols/{id}/markdown` liefert standardmäßig die **öffentliche** Fassung, auch wenn der Aufrufer interne Teile lesen darf. Mit `?version=internal` kommt die interne Fassung. Wer sie nicht lesen darf, bekommt dafür 403 und nie stattdessen den öffentlichen Text.

`GET /api/v1/protocols/{id}/export.zip` liefert ein ZIP mit dem Text, den Anhängen und einer `manifest.json`. Es gelten dieselben Regeln: standardmäßig die öffentliche Fassung, mit `?version=internal` der ganze Text und alle Anhänge. Die Seite [Datenexport](data-export.md#das-zip-eines-protokolls) beschreibt die Dateien.

## Schreiben

Zwei Operationen schreiben, und nur mit einem API-Schlüssel:

- `POST /api/v1/protocols/{id}/agenda/{anchor}/append` mit `{ "markdown": "…" }` fügt Text am Ende eines Tagesordnungspunkts an (`core:protocol.edit`). Den Anker liefert `GET …/agenda`. Wer das Protokoll offen hat, sieht den Text sofort, und der Verlauf nennt den API-Schlüssel als Urheber. Der Text hat höchstens 20.000 Zeichen und darf keine Überschrift eines Tagesordnungspunkts und keinen offenen Block enthalten.
- `POST /api/v1/protocols/{id}/publish` mit `{ "version": 7 }` veröffentlicht einen Entwurf (`core:protocol.publish`). Die Version ist die aus `GET /api/v1/protocols/{id}`; hat sich das Protokoll seither geändert, wird die Anfrage abgelehnt. Es halten dieselben Probleme auf wie im Dialog zum Veröffentlichen; `GET …/diagnostics` listet sie.

## Antworten und Fehler

Antworten sind JSON, außer dem Text eines Protokolls (`text/markdown`) und Dateien. Auch Fehler sind JSON, mit einem `code`:

| Status | Bedeutung |
| --- | --- |
| 400 | Die Eingabe ist nicht gültig (`invalid-input` und genauere Codes). |
| 401 | Die Anfrage braucht eine Anmeldung oder einen gültigen Schlüssel (`unauthenticated`). |
| 403 | Der Aufrufer darf das nicht (`forbidden`). |
| 404 | Das gibt es nicht, oder der Aufrufer darf es nicht sehen. |
| 405 | Die Adresse kennt diese Methode nicht (`method-not-allowed`). |
| 409 | Der Zustand passt nicht, zum Beispiel `publish-blocked`, `protocol-changed` oder `protocol-read-only`. |
| 429 | Das Kontingent ist aufgebraucht (`rate-limited`), mit `Retry-After` in Sekunden. |

Was du nicht lesen darfst, wird als nicht vorhanden beantwortet; so verrät die Antwort nicht, welche Protokolle es gibt. Wer ohne Anmeldung etwas abfragt, das eine braucht, bekommt 401.

## Kontingente

- Ein API-Schlüssel darf 120 Anfragen pro Minute stellen.
- Ohne Anmeldung sind es 60 Anfragen pro Minute und Adresse.
- Anfragen von Angemeldeten zählen nicht auf das Kontingent der API.

Gezählt wird in der Datenbank, die Kontingente gelten also über alle Instanzen hinweg.

## Benachrichtigt werden statt nachfragen

Um auf ein Ereignis zu reagieren, etwa eine Veröffentlichung, nimm [Webhooks](webhooks.md), statt immer wieder abzufragen.

## Versionen

Dies ist Version 1 der API (das Präfix `/api/v1`). Änderungen, die vorhandene Clients stören, bekommen ein neues Präfix; Ergänzungen nicht. Ignoriere also Felder, die du nicht kennst.
