---
title: Mehrere Instanzen betreiben
order: 70
audience: admin
---

# Mehrere Instanzen betreiben

Beliebig viele gleiche Instanzen können dasselbe Tingbok bedienen. Fällt eine aus, machen die anderen weiter, und Upgrades brauchen keine Auszeit. Diese Seite ist für alle, die die Server betreiben; alle Einstellungen beschreibt das README des Projekts.

## Wie es funktioniert

Die Instanzen teilen sich eine PostgreSQL-Datenbank und einen Dateispeicher und behalten nichts Wichtiges für sich. Ein Load Balancer davor gibt jede Anfrage an irgendeine von ihnen. Er braucht keine festen Zuordnungen (Sticky Sessions), und zwei Personen können am selben Protokoll schreiben, während sie mit verschiedenen Instanzen verbunden sind.

## Was du brauchst

- **Eine Datenbank**, die jede Instanz erreicht.
- **Einen Dateispeicher** für Anhänge und PDFs: ein Verzeichnis, das jede Instanz einbindet, oder einen S3-kompatiblen Bucket. Nimm überall dieselbe Einstellung.
- **Dieselbe Konfiguration auf jeder Instanz**, auch dieselben Geheimnisse und dieselbe Zeitzone `TZ`. Mit verschiedenen Zeitzonen liefen Erinnerungen und Regeln zu verschiedenen Zeiten.
- **Dieselbe Version und dieselben Plugins**, also dasselbe Image.
- **Einen Load Balancer**, der WebSocket-Verbindungen weiterreicht, für `/collab/` (gemeinsames Schreiben) und `/live` (Seiten, die sich selbst aktualisieren).

## Einrichten

Das Projekt enthält ein Beispiel mit zwei Instanzen hinter einem Proxy, `docker-compose.replicas.yml`:

```sh
docker compose -f docker-compose.replicas.yml up -d
```

Richte die Zustandsprüfung des Load Balancers auf `/readyz`. Die Adresse antwortet mit 200, wenn die Instanz Anfragen annehmen kann, sonst mit 503 und dem Grund. `/healthz` sagt nur, dass der Prozess lebt. Jede Instanz aktualisiert die Datenbank beim Start selbst, eine nach der anderen.

## Datenbankverbindungen

Halte die Summe unter `max_connections` des Datenbankservers. Jede Instanz öffnet:

| Wofür | Verbindungen |
| --- | --- |
| Die App | bis zu `DB_POOL_MAX` (standardmäßig 10) |
| Hintergrundjobs | bis zu 4 |
| Nachrichten zwischen den Instanzen | 1 |
| Jedes aktivierte Plugin | bis zu `PLUGIN_DB_POOL_MAX` (standardmäßig 2) |

Ein Beispiel: Drei Instanzen mit neun Plugins und den Standardwerten öffnen höchstens 3 × (10 + 4 + 1 + 9 × 2) = 99 Verbindungen. Beim Start braucht eine Instanz kurz eine mehr.

## Ein Verbindungspooler vor der Datenbank

Die Instanzen teilen einander Änderungen über `LISTEN` und `NOTIFY` von PostgreSQL mit. Das funktioniert nicht durch einen Pooler im Transaktionsmodus, etwa PgBouncer. Setze `DB_BUS_HOST` und `DB_BUS_PORT` dann auf die Datenbank selbst; alles andere darf durch den Pooler gehen.

## Hintergrundjobs

Erinnerungen, Mails, Webhooks und andere Arbeiten im Hintergrund stehen in der Datenbank, und jede Instanz übernimmt sie. Um jeden Job kümmert sich eine Instanz. Fällt sie mittendrin aus, wiederholt ihn eine andere. Du kannst die Arbeit aufteilen:

- `WORKER_ONLY=1`: Diese Instanz erledigt nur Hintergrundarbeit und liefert keine Seiten aus.
- `WORKER_DISABLED=1`: Diese Instanz liefert nur Seiten aus. Mindestens eine andere muss die Hintergrundarbeit erledigen.

## Upgrades ohne Auszeit

Ersetze die Instanzen nacheinander. Die erste neue aktualisiert die Datenbank, die alten arbeiten währenddessen weiter. Lies vorher die Versionshinweise: Wenn du etwas tun musst, steht es dort unter *Upgrade*. Eine alte Instanz, die nicht mehr zur Datenbank passt, meldet sich auf `/readyz` als nicht bereit.

Eine Instanz, die beendet wird, schließt begonnene Anfragen und Jobs noch ab, bis zu 30 Sekunden lang. Wer gerade schreibt, wird von selbst mit einer anderen Instanz verbunden; nichts Getipptes geht verloren.

## Wenn etwas nicht stimmt

| Du siehst | Prüfe |
| --- | --- |
| Änderungen anderer erscheinen erst nach einigen Sekunden | `bus` in `/readyz`. Die Instanzen hören einander nicht; prüfe `DB_BUS_HOST` und den Pooler. |
| Bilder oder PDFs fehlen ab und zu | Den Dateispeicher. Eine Instanz benutzt ein anderes Verzeichnis oder einen anderen Bucket. |
| Die Datenbank lehnt Verbindungen ab | Die Summe in der Tabelle oben. |
| `/readyz` antwortet mit 503 | Die genannte Prüfung: Datenbank, Schema, Jobs, Speicher oder Bus. |
