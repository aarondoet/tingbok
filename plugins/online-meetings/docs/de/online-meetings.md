---
title: Online-Sitzungen
order: 10
audience: user
---

# Online-Sitzungen

Das Plugin **Online-Sitzungen** gibt jeder Sitzung eines Sitzungstyps einen Raum auf dem eigenen Videoserver: **Jitsi Meet** oder **BigBlueButton**. Der Beitritt gelingt mit einem Klick aus Tingbok, und der Raum öffnet kurz vor Beginn. Es baut auf dem Plugin **Sitzungen** auf, das aktiv sein muss.

## Einer Sitzung beitreten

Der Raum einer Sitzung erscheint an diesen Stellen, für alle, die die internen Teile des Protokolls lesen dürfen:

- neben dem Protokoll der Sitzung, unter **Online-Sitzung**;
- als **Online teilnehmen** in der Karte „Nächste Sitzung“ und auf dem Dashboard;
- als Link der Sitzung in Kalendern, wenn das Plugin **Kalender** aktiv ist;
- in der Kalenderdatei einer Einladung, wenn das Plugin **E-Mail** aktiv ist.

Der Link in Karten, Kalendern und E-Mails ist für alle derselbe. Er fordert dich bei Bedarf zur Anmeldung auf und bringt dich in den Raum, wenn er offen ist. Vorher zeigt er eine Seite, die sagt, wann der Raum öffnet. Du kannst den Link gefahrlos weitergeben: Wer kein Konto hat oder die internen Teile nicht lesen darf, kann darüber nicht beitreten.

Antwortet der Videoserver nicht, zeigt die Seite eine Meldung. Warte ein paar Sekunden und versuche es noch einmal.

## Wann der Raum offen ist

- Der Raum öffnet einige Minuten vor Beginn. Wie viele, legt die Administration des Sitzungstyps fest; voreingestellt sind 15.
- Er schließt, sobald das Protokoll ein Entwurf wird, spätestens 24 Stunden nach Beginn.
- Einer Sitzung mit Datum, aber ohne Uhrzeit, kann man den ganzen Tag beitreten.

Danach ist kein Beitritt aus Tingbok mehr möglich. Wer noch im Raum ist, bleibt dort, bis er oder sie ihn verlässt.

## Wer moderiert

Alle, die das Protokoll bearbeiten dürfen, treten als Moderation bei, alle anderen als normale Teilnehmende. Auf einem Jitsi-Server ohne Tokens kann Tingbok das nicht bestimmen: Dort moderiert die erste Person im Raum.

## Eine Sitzung an einem anderen Ort

Eine **url** im Sitzungsblock eines Protokolls geht vor. Eine solche Sitzung hat keinen Raum dieses Plugins, und ihre Links führen zur Adresse im Block. Siehe die Anleitung des Plugins **Sitzungen**.

## Was der Videoserver erfährt

- **Über die Sitzung:** den Namen des Sitzungstyps und das Datum. Weder der Titel des Protokolls noch sein Text wird übertragen. Der Name des Raums ist ein zufällig aussehender Code, der sich aus dem Protokoll nicht erraten lässt.
- **Über eine Person:** den Namen in Tingbok, ob sie moderiert, und eine ID, die nur für den Videoserver gebildet wird. Es ist nicht die ID des Kontos. Eine E-Mail-Adresse wird nicht übertragen. Ein Jitsi-Server ohne Tokens erfährt nichts und fragt selbst nach einem Namen.

Räume auf BigBlueButton werden mit ausgeschalteter Aufzeichnung angelegt.

Ein Dienst, den ein anderes Plugin ergänzt, erfährt möglicherweise mehr. Was genau, steht in der Anleitung dieses Plugins.

## Für die Administration

Jeder Sitzungstyp hat seinen eigenen Videoserver. Öffne den Sitzungstyp, gehe zu **Online-Sitzungen** und wähle den **Videoserver**. Trage dann die Minuten vor Beginn und die Adresse des Servers ein. Die Einstellungen werden mit dem Sitzungstyp gespeichert. Ein Secret wird verschlüsselt gespeichert und nie wieder angezeigt: Lass sein Feld leer, um es zu behalten. Wenn du die Adresse änderst, gib das Secret erneut ein.

Ein Termin, der schon in einem Kalender steht, bekommt den Link bei seiner nächsten Aktualisierung, etwa wenn sich das Datum der Sitzung ändert.

### Jitsi Meet

Trage die Adresse des Servers ein, etwa `https://meet.example.org`. Es gibt zwei Arten, ihn zu betreiben:

- **Ohne Tokens:** Lass **App-ID** und **App-Secret** leer. Wer die Adresse eines Raums erfährt, kann ihn jederzeit betreten, auch nach der Sitzung und ohne Konto.
- **Mit Tokens (empfohlen):** Richte auf dem Jitsi-Server die Anmeldung mit Tokens ein und trage deren App-ID und App-Secret ein. Tingbok signiert dann für jede Person und jeden Raum ein Token, das höchstens vier Stunden gilt und nie länger als die Sitzung. Ohne Token lässt der Server niemanden ein.

Mit Tokens muss Jitsi die Moderation aus dem Token übernehmen. Im Docker-Setup von Jitsi heißt das:

```
ENABLE_AUTH=1
AUTH_TYPE=jwt
JWT_APP_ID=tingbok
JWT_APP_SECRET=<ein langer zufälliger Text>
ENABLE_AUTO_OWNER=false
XMPP_MUC_MODULES=token_affiliation
```

`ENABLE_AUTO_OWNER=false` verhindert, dass Jitsi die erste Person zur Moderation macht, und das Modul `token_affiliation` liest die Moderation aus dem Token. Aktuelle Versionen von Jitsi bringen das Modul mit. Für ältere steht es in der Sammlung der Community-Module (`jitsi-contrib/prosody-plugins`) und muss installiert werden. Prüfe mit zwei Konten, von denen nur eines das Protokoll bearbeiten darf, dass nur dieses moderiert.

### BigBlueButton

Führe auf dem Server `bbb-conf --secret` aus und trage die **URL** und das **Secret** ein, die der Befehl ausgibt. Nötig ist Version 2.4 oder neuer. Tingbok legt den Raum an, wenn die erste Person beitritt.

### Server in einem privaten Netz

Einen BigBlueButton-Server ruft Tingbok selbst auf, und zwar nur unter öffentlichen Adressen. Hat dein Server eine private Adresse, nennt ihn der Betrieb der Instanz in der Umgebungsvariablen `ONLINE_MEETINGS_ALLOW_PRIVATE`:

| Wert | Bedeutung |
| --- | --- |
| `bbb.lan` | Dieser Host darf eine private Adresse haben. |
| `http://bbb.lan` | Ebenso, und er darf ohne Verschlüsselung aufgerufen werden. |
| `*` | Jede private Adresse darf aufgerufen werden. |

Mehrere Einträge werden mit Kommas getrennt. Einen Jitsi-Server ruft Tingbok nie auf, das tun nur die Browser der Teilnehmenden, deshalb braucht er keinen Eintrag.

### Dienste anderer Plugins

Andere Plugins können einen Videodienst ergänzen. Er steht dann in der Liste unter **Videoserver** und hat eigene Einstellungen in seinem Plugin. Wird dieses Plugin ausgeschaltet, haben die Sitzungen des Sitzungstyps keinen Raum, bis es wieder läuft oder du einen anderen Server wählst. Sie wechseln nie von selbst zu einem anderen Server.

## Grenzen

Das Plugin selbst legt keine Räume bei Zoom, Microsoft Teams oder anderen Diensten an. Ohne ein Plugin, das den Dienst ergänzt, trage den Link einer solchen Sitzung als **url** in ihren Block ein. Es zeichnet keine Sitzungen auf und füllt die Anwesenheit nicht danach aus, wer beigetreten ist.
