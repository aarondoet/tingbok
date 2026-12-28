---
title: Chat
order: 14
audience: user
---

# Chat

Das Plugin **Chat** schreibt kurze Nachrichten in die Kanäle eines Chats, wenn mit den Protokollen eines Sitzungstyps etwas geschieht, und erinnert an Sitzungen. Es arbeitet mit Slack, Mattermost, Rocket.Chat und Discord und mit jedem Dienst, den eine **Apprise-API** erreicht, etwa Microsoft Teams, Matrix oder Telegram.

## Was gemeldet wird

Jeder Sitzungstyp wählt seine Kanäle und für jeden Kanal, was dort gemeldet wird:

| Meldung | Wann |
| --- | --- |
| **Protokoll veröffentlicht** | Ein Protokoll wurde veröffentlicht. |
| **Protokoll genehmigt** | Das Protokoll einer Sitzung wurde genehmigt, durch einen Beschluss in einer Sitzung oder im Umlaufverfahren. Braucht das Plugin **Sitzungen**. |
| **Antrag entschieden** | Ein Antrag wurde angenommen oder abgelehnt, oder die Entscheidung hat sich geändert. Braucht das Plugin **Anträge**. |
| **Aufgabe zugewiesen** | Jemand ist für eine Aufgabe zuständig geworden. Braucht das Plugin **Aufgaben**. |

Entscheidungen und Aufgaben werden gemeldet, sobald ein Entwurf sie enthält, also vor der Veröffentlichung. Wird eine Entscheidung im Entwurf korrigiert, bekommt der Kanal eine zweite Nachricht. Fällige Aufgaben werden nicht gemeldet: Die Zuständigen bekommen ihre eigenen Erinnerungen.

Eine Nachricht sieht so aus:

> Vorstand, 5. Januar 2027: Antrag M-12 „Zehn Stühle kaufen“ wurde angenommen.
> https://tingbok.example.org/protocols/vorstand-2027-01-05

**Alte Protokolle bleiben still.** Über ein Protokoll, dessen Sitzung mehr als 30 Tage zurückliegt, wird nichts gemeldet. Du kannst also alte Protokolle importieren oder veröffentlichen, ohne einen Kanal zu füllen. Für Regeln gilt das nicht, siehe unten.

## Was eine Nachricht nie enthält

- **Interne Teile.** Eine Nachricht zitiert nur die öffentliche Fassung eines Protokolls. Ein Antrag oder eine Aufgabe in einem internen Teil wird gar nicht gemeldet.
- **Personen.** Erwähnungen wie `@anna` und Mailadressen im Text eines Antrags oder einer Aufgabe werden durch `…` ersetzt, und eine Nachricht sagt nicht, wer zuständig ist. Ein Name, der als normaler Text dasteht, lässt sich nicht erkennen und bleibt stehen.

Eine Nachricht aus einem Entwurf kann dem Kanal trotzdem eine Entscheidung verraten, bevor das Protokoll öffentlich ist. Der Link verlangt eine Anmeldung und zeigt nur, was man lesen darf.

## Die Kanäle eines Sitzungstyps wählen

Wer einen Sitzungstyp verwaltet, wählt unter den Kanälen, die die Administration angelegt hat.

1. Öffne den Sitzungstyp und gehe zu **Chat**.
2. Wähle **Chat-Kanal hinzufügen**, dann den Kanal und was darin gemeldet wird.
3. Speichere den Sitzungstyp.

## Erinnerungen und andere Nachrichten durch eine Regel

Die Regeln eines Sitzungstyps haben die Aktion **Chat-Nachricht senden**. Damit erinnerst du einen Kanal an eine Sitzung, zum Beispiel einen Tag vor Beginn, oder teilst ihm mit, dass die Tagesordnung gesperrt ist.

- **Kanal** ist das Ziel der Nachricht. Er muss nicht unter **Chat** gewählt sein.
- **Text** kann leer bleiben. Dann bekommt der Kanal eine übliche Erinnerung in seiner eigenen Sprache. Schreibe für alles andere einen eigenen Satz, etwa „Die Tagesordnung steht jetzt fest“.

Der Sitzungstyp, das Datum und ein Link zum Protokoll kommen immer dazu. Was du schreibst, geht unverändert in den Kanal: Lass Namen und Internes weg. **Vorschau** zeigt die Nachricht für ein Protokoll, ohne sie zu senden.

## Für die Administration

### Einen Kanal anlegen

Öffne **Administration**, dann **Plugins**, und gehe zu **Chat-Kanäle**. Wähle **Kanal hinzufügen** und fülle aus:

- **Name:** Ihn sehen alle, die einen Sitzungstyp verwalten.
- **Dienst** und **Adresse:** siehe unten. Die Adresse wird verschlüsselt gespeichert und nie wieder angezeigt, denn wer sie kennt, kann in den Kanal schreiben. Lass das Feld leer, um sie zu behalten, wenn du etwas anderes änderst.
- **Sprache der Nachrichten:** Jeder Kanal hat seine eigene.

Wähle danach **Testen**. Eine Testnachricht geht an den Kanal, und die Liste der neuesten Nachrichten zeigt, was daraus geworden ist.

### Slack-kompatibler Webhook

| Dienst | Adresse |
| --- | --- |
| Slack, Mattermost, Rocket.Chat | Die Adresse eines **eingehenden Webhooks**, den du im Dienst anlegst. |
| Discord | Die Adresse eines Webhooks des Kanals, mit `/slack` am Ende. |

### Apprise-API

[Apprise API](https://github.com/caronc/apprise-api) ist ein eigener Server, der Nachrichten an viele Dienste weitergibt. Lege dort die Adressen deiner Dienste unter einem Schlüssel ab und trage die Adresse mit diesem Schlüssel ein, etwa `https://apprise.example.org/notify/vorstand`. Mit einem **Tag** bekommen nur die Dienste mit diesem Tag die Nachrichten.

### Dienste in einem privaten Netz

Tingbok ruft nur öffentliche Adressen mit `https://` auf. Hat dein Dienst eine private Adresse, etwa eine Apprise-API neben Tingbok, nennt ihn der Betrieb der Instanz in der Umgebungsvariablen `CHAT_ALLOW_PRIVATE`:

| Wert | Bedeutung |
| --- | --- |
| `apprise.lan` | Dieser Host darf eine private Adresse haben. |
| `http://apprise:8000` | Ebenso, und er darf ohne Verschlüsselung aufgerufen werden. |
| `*` | Jede private Adresse darf aufgerufen werden. |

Mehrere Einträge werden mit Kommas getrennt.

### Wenn eine Nachricht nicht ankommt

Antwortet ein Dienst nicht oder lehnt er eine Nachricht ab, versucht Tingbok es erneut: insgesamt neunmal in etwa zwei Stunden, mit immer längeren Pausen. Die Liste **Neueste Nachrichten** zeigt die letzten 100 Nachrichten mit ihrem Status und dem Grund des letzten Fehlers, nicht aber ihren Text. Nach dem letzten Versuch ist eine Nachricht **Fehlgeschlagen**, und du kannst sie von dort noch einmal senden. Die Einträge werden nach 90 Tagen gelöscht.

In seltenen Fällen kommt eine Nachricht zweimal an, etwa wenn ein Dienst sie annimmt, seine Antwort aber verloren geht.

### Einen Kanal entfernen

Sitzungstypen und Regeln, die den Kanal nutzen, senden dort nichts mehr. Wartende Nachrichten werden verworfen, und die Einträge des Kanals verschwinden aus der Liste.

## Grenzen

Das Plugin sendet nur. Es nimmt keine Befehle aus einem Chat entgegen und schickt Personen keine Direktnachrichten.
