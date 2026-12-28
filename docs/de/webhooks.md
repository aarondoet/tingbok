---
title: Webhooks
order: 50
audience: admin
---

# Webhooks

Ein Webhook sendet eine signierte Nachricht an eine Adresse, die du einrichtest, wenn in Tingbok etwas geschieht, etwa wenn ein Protokoll veröffentlicht oder eine Tagesordnung gesperrt wird. Administratoren mit der Berechtigung für Webhooks verwalten sie unter **Webhooks** im Verwaltungsbereich. Für lesbare Nachrichten in den Kanälen eines Chats gibt es das offizielle Plugin **Chat**.

## Einen Endpunkt hinzufügen

Gib eine Adresse ein, die mit `https://` beginnt. Kreuze die Ereignisse an, die der Endpunkt erhalten soll. Der Schalter **Ereignisse an diesen Endpunkt senden** ist bei einem neuen Endpunkt eingeschaltet, sodass er sofort sendet; schalte ihn aus, um den Endpunkt ohne Versand hinzuzufügen, und wieder ein, um später zu beginnen. Beim Hinzufügen zeigt die Seite das **Geheimnis** des Endpunkts einmal an. Kopiere es jetzt: Es wird nicht erneut angezeigt. Wenn du es verlierst, ersetze das Geheimnis; die Empfänger brauchen dann das neue.

Adressen in privaten Netzen, auf der Loopback-Schnittstelle oder in Link-Local-Bereichen werden standardmäßig abgelehnt, damit eine eingetippte Adresse das eigene Netz der Instanz nicht erreichen kann. Ein Betreiber kann bestimmte Hosts mit `WEBHOOK_ALLOW_PRIVATE` erlauben, etwa `WEBHOOK_ALLOW_PRIVATE=empfaenger.lan,*.intern.example`, oder jede private Adresse mit `WEBHOOK_ALLOW_PRIVATE=*`. Adressen mit `http://` werden abgelehnt, außer der Betreiber nennt den Host mit einem `http://`-Eintrag, etwa `WEBHOOK_ALLOW_PRIVATE=http://empfaenger.lan`: Über HTTP gehen Inhalt und Signatur unverschlüsselt hinaus.

## Ereignisse

| Ereignis | Wann es gesendet wird |
| --- | --- |
| `protocol.created` | Ein Protokoll wird angelegt. |
| `protocol.status-changed` | Ein Protokoll wechselt den Status (zum Beispiel von Entwurf zu veröffentlicht). |
| `protocol.published` | Ein Protokoll wird veröffentlicht. |
| `protocol.unpublished` | Ein veröffentlichtes Protokoll wird zurückgezogen. |
| `protocol.deleted` | Ein Protokoll wird gelöscht. |
| `agenda.locked` | Eine Tagesordnung wird gesperrt. |
| `attachment.added` | Ein Anhang wird zu einem Protokoll hochgeladen. |
| `plugin.enabled` | Ein Plugin wird eingeschaltet. |

Plugins können eigene Ereignisse ergänzen; sie erscheinen mit den Kernereignissen, sobald das Plugin eingeschaltet ist.

Die Ereignisdaten enthalten nur Metadaten und Verweise: IDs, den Namen der Sitzungsart mit dem Datum als Bezeichnung, das Datum, einen absoluten Link zum Protokoll und die Änderung selbst. Dokumenttext und interne Titel werden nie gesendet.

## Was ein Empfänger erhält

Jedes Ereignis ist ein `POST` mit einem JSON-Körper `{ "id", "type", "at", "data" }` und diesen Headern:

- `X-Event-Id`: derselbe Wert für jeden Endpunkt und jeden Versuch. Duplikate erkennst du daran.
- `X-Timestamp`: der Zeitpunkt des Versuchs in Unix-Sekunden.
- `X-Signature`: `sha256=` gefolgt von der HMAC-SHA256 mit dem Geheimnis des Endpunkts über den Zeitstempel, einen Punkt und die genauen Bytes des Körpers.

Ein Empfänger sollte die Signatur nachrechnen, zeitkonstant vergleichen und einen Zeitstempel ablehnen, der mehr als fünf Minuten von seiner eigenen Uhr entfernt ist. Er muss innerhalb von zehn Sekunden mit einem Status von 200 bis 299 antworten; alles andere zählt als fehlgeschlagener Versuch.

## Zustellungen und Wiederholungen

Eine fehlgeschlagene Zustellung wird bis zu achtmal erneut versucht, mit wachsenden Pausen von höchstens einer Stunde, also insgesamt neunmal. Nach dem letzten Versuch ist die Zustellung **fehlgeschlagen**. Das Zustellprotokoll jedes Endpunkts zeigt die neuesten Zustellungen mit Status, Anzahl der Versuche, der letzten Antwort und dem letzten Fehler des Empfängers. Eine fehlgeschlagene oder verhinderte Zustellung lässt sich aus dem Protokoll erneut senden. Eine Zustellung bleibt 90 Tage im Protokoll.

Eine Zustellung ist **verhindert**, wenn ein installiertes Plugin ihre Versendung ablehnt; sie wird dann nicht wiederholt.

## Ausschalten und Löschen

Ein ausgeschalteter Endpunkt erhält keine neuen Ereignisse, doch bereits wartende Zustellungen werden weiterhin versucht. Das Löschen eines Endpunkts entfernt sein Zustellprotokoll; Ereignisse, die auf ihn warten, werden verworfen.
