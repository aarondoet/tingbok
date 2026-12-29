---
title: KI-Assistent
order: 19
audience: user
---

# KI-Assistent

Das Plugin **KI-Assistent** hilft beim Schreiben von Protokollen. Es macht aus der Aufnahme einer Sitzung eine Abschrift und schlägt für einen Tagesordnungspunkt einen Text vor, aus der Abschrift oder aus deinen Notizen. Du entscheidest, was in das Protokoll kommt, und nichts, was eine KI geschrieben hat, wird veröffentlicht, bevor jemand es geprüft hat.

Die Arbeit macht ein KI-Dienst, den die Administration auswählt, im Internet oder auf einem eigenen Server. Alles ist aus, bis sie einen hinzufügt und jemand ihn für eine Sitzungsart erlaubt.

## Was wann gesendet wird

Nichts wird von selbst gesendet. Eine Anfrage geht nur hinaus, wenn jemand eine Aufnahme hochlädt oder nach einem Text fragt.

| Aktion | Was der Dienst bekommt |
| --- | --- |
| Eine Aufnahme hochladen | Die Aufnahme, in Teilen von zehn Minuten. Danach bekommt der Dienst für Texte die Abschrift und die Titel der Tagesordnungspunkte, um zu finden, wo jeder Punkt beginnt. |
| **Text vorschlagen**, aus der Abschrift | Den Titel und die Notizen dieses Tagesordnungspunkts und die Stelle der Abschrift, die dazu gehört. |
| **Text vorschlagen**, aus den Notizen | Den Titel und die Notizen dieses Tagesordnungspunkts. |

Eine Aufnahme gilt immer als intern, denn niemand weiß vorher, was darin gesagt wird. Sie wird nur gesendet, wenn die Sitzungsart Internes erlaubt.

Bevor du den Assistenten zum ersten Mal benutzt, liest du den **Hinweis zum Datenschutz** der Administration. Ändert sie ihn, wirst du noch einmal gefragt.

## Von der Aufnahme zur Abschrift

Du findest den Assistenten neben dem Editor eines Protokolls, das noch nicht veröffentlicht ist.

1. Wähle unter **Aufnahme hochladen** die Datei aus. Übliche Ton- und Videoformate funktionieren, etwa MP3, M4A, WAV und MP4.
2. Lies den Hinweis und bestätige, dass **alle Anwesenden** der Aufnahme und ihrer Abschrift **zugestimmt haben**. In vielen Ländern ist es strafbar, eine Sitzung ohne diese Zustimmung aufzunehmen. Dein Name und die Uhrzeit werden im Audit-Protokoll gespeichert.
3. Wähle **Hochladen und abschreiben** und lass die Seite offen, bis alles hochgeladen ist.

Dein Browser verkleinert die Aufnahme und lädt sie in kleinen Stücken hoch. Bricht das ab, wähle dieselbe Datei noch einmal: Es geht dort weiter, wo es aufgehört hat. Ein Protokoll nimmt bis zu zehn Aufnahmen von je bis zu zehn Stunden auf.

Die Abschrift erscheint Teil für Teil, auch wenn du die Seite verlassen hast. Eine Maschine hat sie geschrieben, rechne also mit Fehlern, vor allem bei Namen und Zahlen. Sie sagt nicht, wer spricht. Bei manchen Modellen sind die Zeiten nur geschätzt.

### Wo jeder Tagesordnungspunkt beginnt

Ist die Abschrift vollständig, sucht die KI die Stelle, an der jeder Tagesordnungspunkt beginnt. Prüfe diese Stellen: Bei jedem Punkt kannst du unter **Beginnt in der Abschrift bei** eine andere wählen, oder **Kommt nicht vor**. **Was gesagt wurde** zeigt die Stelle, aus der ein Vorschlag geschrieben wird.

## Vorgeschlagene Texte

Wähle **Text vorschlagen** bei einem Tagesordnungspunkt. Das geht auch ohne Aufnahme: Dann entsteht der Text aus den Notizen im Protokoll. Es kann einige Minuten dauern, und du kannst solange weiterarbeiten.

- **In das Protokoll übernehmen** fügt den Text am Ende des Tagesordnungspunkts an, als von KI geschrieben gekennzeichnet.
- **Verwerfen** löscht den Vorschlag.

### Einen Text prüfen

Im Protokoll steht der Text in einem gekennzeichneten Block, **Von KI geschrieben, noch nicht geprüft**. Vergleiche ihn mit dem, was gesagt wurde, und korrigiere ihn. Wähle dann in der Vorschau beim Block **Geprüft**, und er wird normaler Text. Auch PDFs und andere Exporte eines Entwurfs zeigen die Kennzeichnung.

**Ein Protokoll mit einem ungeprüften Block lässt sich nicht veröffentlichen.** Du kannst den Block auch löschen. Im Quelltext sieht er so aus:

````markdown
```ai-text
---
from: transcript
---
Die Gruppe verglich drei Angebote und wählte das zweite.
```
````

Arbeitest du nur im Quelltext, lösche statt **Geprüft** die Zeilen um den Text herum.

## Wie lange etwas aufbewahrt wird

| Was | Gelöscht |
| --- | --- |
| Aufnahme | Sobald sie abgeschrieben ist, Teil für Teil |
| Abschrift und Vorschläge | Wenn das Protokoll veröffentlicht wird, spätestens nach 30 Tagen |

Keine Einstellung verlängert das. Alle, die das Protokoll bearbeiten dürfen, können die Abschrift lesen und eine Aufnahme mit ihrer Abschrift früher löschen. Beides wird nie Teil des Protokolls oder seines Verlaufs.

Nur der Text, den du in das Protokoll übernimmst, bleibt. Der Dienst behält vielleicht eigene Kopien: Was er damit macht, liegt bei seinem Betreiber und sollte im Hinweis stehen.

## Eine Sitzungsart einrichten

Wer eine Sitzungsart verwaltet, öffnet sie und geht zu **KI-Assistent**:

| Einstellung | Bedeutung |
| --- | --- |
| **Dienst für Textvorschläge** | Bekommt den Titel und die Notizen eines Tagesordnungspunkts, wenn jemand nach einem Text fragt. |
| **Dieser Dienst darf auch Internes bekommen** | Dann bekommt er auch interne Tagesordnungspunkte und Abschriften. Ohne das entstehen Vorschläge nur aus öffentlichen Notizen. |
| **Dienst für Aufnahmen** | Hört Aufnahmen. Zur Wahl stehen nur Dienste, die Internes bekommen dürfen. |
| **Wünsche für die Texte** | Wie die Texte klingen sollen, in eigenen Worten, etwa „Nur Ergebnisse, keine Namen“. Ohne Angabe sind sie kurz und neutral. |

Dass die KI nichts hinzufügt, was nicht gesagt wurde, und in der Sprache des Protokolls schreibt, gilt als Regel immer. Keine Regel macht ein Sprachmodell zuverlässig, darum muss jeder Text geprüft werden.

## Für die Administration

### Den Hinweis schreiben

Öffne **Administration**, dann **Plugins**, und schreibe in den Einstellungen des KI-Assistenten den **Hinweis zum Datenschutz**. Ohne ihn kann niemand den Assistenten benutzen. Schreibe, welche Dienste was bekommen, wo sie stehen, wer sie betreibt, wie lange sie Daten behalten und welche Regeln in deiner Organisation gelten.

### Einen Dienst hinzufügen

Wähle unter **KI-Dienste** den Knopf **Dienst hinzufügen**. Jeder Dienst mit der Schnittstelle von OpenAI funktioniert: `chat/completions` für Texte und `audio/transcriptions` für Aufnahmen.

| Feld | Bedeutung |
| --- | --- |
| **Name** | Wer eine Sitzungsart verwaltet, sieht ihn. Schreibe hinein, wo der Dienst steht. |
| **Adresse** | Der Anfang der Schnittstelle, meist mit `/v1/` am Ende, etwa `http://ollama:11434/v1/`. |
| **API-Schlüssel** | Wird verschlüsselt gespeichert und nie wieder angezeigt. Lass das Feld leer, wenn der Dienst keinen braucht. |
| **Modell für Texte** | Der Name, den der Dienst ihm gibt. Leer, wenn der Dienst keine Texte schreibt. |
| **Modell für Aufnahmen** | Dasselbe für Abschriften, etwa `whisper-large-v3`. |
| **Dieser Dienst darf Internes bekommen** | Ohne das kann ihn keine Sitzungsart für interne Teile, Abschriften oder Aufnahmen nutzen. |

Für Texte auf einem eigenen Rechner ist ein Modell mit mindestens 4 Milliarden Parametern ein guter Anfang. Kleinere übersehen Tagesordnungspunkte und antworten oft auf Englisch. Schreibe dann die Sprache in die **Wünsche für die Texte**, etwa „Schreibe auf Deutsch“. Ein Modell, das vor der Antwort „nachdenkt“, kann ohne Grafikkarte viele Minuten brauchen.

Wähle danach **Testen**: Tingbok sendet jedem Modell eine kurze Anfrage ohne eigene Inhalte.

Änderst du die Adresse, gilt der Dienst als neuer. Jede Sitzungsart muss ihn dann noch einmal auswählen, damit keine Inhalte an einen Ort gehen, dem niemand zugestimmt hat.

### Dienste in einem privaten Netz

Tingbok ruft nur öffentliche Adressen mit `https://` auf. Hat ein Dienst eine private Adresse, etwa ein Ollama neben Tingbok, nennt der Betrieb der Instanz ihn in der Umgebungsvariablen `AI_ASSIST_ALLOW_PRIVATE`:

| Wert | Bedeutung |
| --- | --- |
| `ai.lan` | Dieser Host darf eine private Adresse haben. |
| `http://ollama:11434` | Dasselbe, und er darf unverschlüsselt aufgerufen werden. |
| `*` | Jede private Adresse darf aufgerufen werden. |

Mehrere Einträge werden mit Kommas getrennt.

### Wenn ein Dienst nicht antwortet

Tingbok versucht jede Anfrage bis zu fünfmal, über einige Minuten, und länger, wenn der Dienst um eine Pause bittet. Danach zeigt das Protokoll den Grund, mit **Noch einmal versuchen**. Ein falscher Schlüssel oder ein unbekanntes Modell scheitert sofort. Ein fertiger Teil einer Aufnahme wird nicht noch einmal abgeschrieben.

Eine Person kann bis zu 60 Texte in einer Stunde anfordern und bis zu 40 Aufnahmen an einem Tag beginnen.

### Browser

Browser verkleinern Aufnahmen nur auf Seiten mit `https://`. Ohne das sind die Teile etwa zehnmal so groß, und das Hochladen dauert länger.
