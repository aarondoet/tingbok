---
title: API-Schlüssel
order: 40
audience: admin
---

# API-Schlüssel

Mit einem API-Schlüssel kann eine Anbindung Tingbok aufrufen, ohne dass jemand angemeldet ist. Schlüssel gehören keinem Konto: Die Administration legt jeden an, wählt, was er darf, und kann ihn widerrufen.

## Einen Schlüssel anlegen

1. Öffne **Administration > API-Schlüssel**. Dafür brauchst du die Berechtigung der Administration, Schlüssel zu verwalten.
2. Gib einen Namen ein, an dem du die Anbindung erkennst, zum Beispiel „Druckstation“.
3. Kreuze die Berechtigungen an, die der Schlüssel braucht. Er hat jede davon bei jeder Sitzungsart. Die Berechtigungen zum Verwalten von Schlüsseln kann ein Schlüssel nicht bekommen.
4. Wähle den Ablauf: nie, 30, 90 oder 365 Tage oder ein Datum. Ein Datum ist der letzte Tag, an dem der Schlüssel gilt, in der Zeitzone der Instanz.
5. Lege den Schlüssel an. **Das Geheimnis wird einmal angezeigt.** Kopiere es jetzt; die Liste behält nur die ersten Zeichen. Ein verlorenes Geheimnis lässt sich nicht wiederherstellen, dann brauchst du einen neuen Schlüssel.

## Einen Schlüssel benutzen

Sende das Geheimnis als Bearer-Token: `Authorization: Bearer <Geheimnis>`. Angenommen wird ein Schlüssel von der [REST-API](rest-api.md) und von den Plugin-Routen, die ein Token akzeptieren; diese nennen die Anleitungen der Plugins. Fehlt der Schlüssel oder ist er unbekannt, widerrufen oder abgelaufen, wird die Anfrage mit Status 401 abgelehnt.

## Grenzen

Ein Schlüssel darf 120 Anfragen pro Minute stellen, über alle Instanzen zusammen gezählt. Darüber antwortet Tingbok mit Status 429 und einem Header `Retry-After`, der die Sekunden bis zum Ende der Minute nennt. Andere Schlüssel betrifft das nicht. Abgelehnte Anfragen gelten nicht als Nutzung.

## Einen Schlüssel widerrufen

Widerrufe einen Schlüssel in der Liste, wenn er nicht mehr gebraucht wird oder in falsche Hände geraten sein könnte. Der Widerruf gilt sofort auf allen Instanzen und lässt sich nicht zurücknehmen; lege stattdessen einen neuen Schlüssel an.

## Was festgehalten wird

Anlegen und Widerrufen stehen im Prüfprotokoll, mit Name und Berechtigungen des Schlüssels. Auch jede Anfrage mit einem Schlüssel wird festgehalten (`core:token.used`), mit der ID des Schlüssels und der Adresse der Anfrage. Die Liste zeigt, wann jeder Schlüssel zuletzt benutzt wurde.

## Noch nicht möglich

- Schlüssel, die zu einem Konto gehören (sie hätten dessen Berechtigungen).
- Ein Limit, das die Administration ändern kann.
