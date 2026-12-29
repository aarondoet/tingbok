---
title: Archiv
order: 18
audience: user
---

# Archiv

Das Plugin **Archiv** legt das PDF jedes veröffentlichten Protokolls an einem Ort außerhalb von Tingbok ab: in einem Ordner in Nextcloud oder auf einem anderen **WebDAV**-Server, oder im Dokumentenarchiv **Paperless-ngx**. Die Administration legt diese Orte an, die Ziele heißen, und jede Sitzungsart wählt aus, welche davon sie nutzt.

Es sendet nur Dateien. Es liest nie Protokolle aus einem Archiv zurück und löscht dort nie etwas, außer wenn ein Ziel frühere Dateien [ersetzt](#wenn-ein-protokoll-korrigiert-wird).

## Das Archiv einer Sitzungsart wählen

Wer eine Sitzungsart verwaltet, macht das einmal:

1. Öffne die Sitzungsart und gehe zu **Archiv**.
2. Wähle **Ziel hinzufügen**, dann das Ziel und wann es ein Protokoll bekommt.
3. Speichere die Sitzungsart.

| Wann | Was abgelegt wird |
| --- | --- |
| **Wenn es veröffentlicht ist** | Das veröffentlichte PDF, gleich nach der Veröffentlichung. |
| **Wenn es genehmigt ist** | Dasselbe PDF, sobald das Protokoll genehmigt ist. Braucht das Plugin **Sitzungen**. |
| **Wenn alle unterschrieben haben** | Das unterschriebene PDF, sobald für jede Rolle unterschrieben wurde. Braucht das Plugin **Unterschriften**. |

Protokolle, die von da an veröffentlicht werden, werden von selbst abgelegt. Gibt es frühere, sagt der Abschnitt, wie viele es sind, und bietet **Frühere Protokolle ablegen** an. Du kannst den Knopf jederzeit wieder benutzen: Protokolle, die schon dort sind, werden ausgelassen.

## Das Archiv eines Protokolls

Unter einem veröffentlichten Protokoll sehen alle, die es bearbeiten dürfen, für jedes Ziel, ob und wann es abgelegt wurde oder warum nicht. **Ans Archiv senden** sendet es noch einmal, etwa wenn jemand die Datei aus Versehen gelöscht hat. Eine Datei, die noch dort ist, wird nicht doppelt gesendet.

## Wenn ein Protokoll korrigiert wird

Ein veröffentlichtes Protokoll korrigierst du, indem du die Veröffentlichung zurücknimmst, es änderst und wieder veröffentlichst. Jedes Ziel hat eine Einstellung dafür, was dann mit der früheren Datei geschieht:

| Einstellung | In einem Ordner | In Paperless-ngx |
| --- | --- | --- |
| **Frühere Datei behalten** | Die neue Datei liegt neben der ersten, mit „v2“ im Namen, dann „v3“ und so weiter. | Die neue Datei wird zu einer neuen Version desselben Dokuments. Vor Version 3 von Paperless-ngx wird sie ein eigenes Dokument. |
| **Frühere Datei ersetzen** | Die neue Datei tritt an die Stelle der früheren. Ob sich die frühere wiederherstellen lässt, hängt vom Server ab. | Die neue Datei wird ein neues Dokument, und das frühere kommt in den Papierkorb. |

Eine Datei behält ihren Namen und Ordner, auch wenn die Sitzungsart später umbenannt oder das Muster des Ziels geändert wird.

## Was im Archiv bleibt

**Auf eine Kopie im Archiv hat Tingbok keinen Einfluss mehr.** Sie bleibt dort, wenn ein Protokoll

- gelöscht oder seine Veröffentlichung zurückgenommen wird,
- vom Plugin **Aufbewahrung** nach Ablauf der Frist gelöscht wird,
- geändert wird, weil personenbezogene Daten von jemandem gelöscht wurden.

Muss eine Datei weg, lösche sie selbst im Archiv. Denk daran, wenn du über Aufbewahrungsfristen entscheidest und wenn jemand die Löschung seiner Daten verlangt.

## Für die Administration

### Ein Ziel anlegen

Öffne **Administration**, dann **Plugins**, und gehe zu **Archivziele**. Wähle **Ziel hinzufügen**, fülle das Formular aus und speichere es. Wähle danach **Testen**: Tingbok meldet sich beim Dienst an, ohne etwas abzulegen.

| Feld | Bedeutung |
| --- | --- |
| **Name** | Ihn sehen alle, die eine Sitzungsart verwalten oder ein Protokoll bearbeiten. |
| **Dienst**, **Adresse**, **Benutzername** | Siehe unten. |
| **Passwort** oder **API-Token** | Wird verschlüsselt gespeichert und nie wieder angezeigt. Lass das Feld leer, um den Wert zu behalten, wenn du etwas anderes änderst. Änderst du die Adresse oder den Dienst, gib ihn neu ein. |
| **Welches PDF abgelegt wird** | Die öffentliche Fassung, außer du wählst die vollständige, siehe [Interne Teile](#interne-teile). |
| **Wenn ein Protokoll korrigiert wird** | Die frühere Datei behalten oder ersetzen, siehe [oben](#wenn-ein-protokoll-korrigiert-wird). |
| **Ordner** und **Dateiname** oder **Titel** | Wie die Protokolle sortiert werden, siehe [Platzhalter](#platzhalter). |

Änderst du die Adresse oder den Dienst, behandelt Tingbok das Ziel als neues, leeres Ziel. Die Sitzungsarten können dann auch dort ihre früheren Protokolle ablegen.

### Nextcloud und andere WebDAV-Server

1. Lege einen Ordner für die Protokolle an, etwa `Protokolle`. Am besten nimmst du ein eigenes Konto, das nur dort schreiben darf.
2. Öffne in Nextcloud die Einstellungen dieses Kontos, gehe zu **Sicherheit** und erstelle ein **App-Passwort**. Verwende es statt des normalen Passworts.
3. Die Adresse ist die des Ordners. In Nextcloud ist das `https://cloud.example.org/remote.php/dav/files/`, dann der Benutzername, dann der Ordner, etwa `archiv/Protokolle/`.

Darunter legt Tingbok die Ordner selbst an. Es überschreibt nie eine Datei, die es nicht selbst abgelegt hat: Ist ein Name vergeben, nimmt es den nächsten mit „v2“ und so weiter.

### Paperless-ngx

Du brauchst Version 2.17 oder neuer. Die Adresse ist die der Startseite. Erstelle das Token im Profil des Kontos, dem die Dokumente gehören sollen. Das Konto muss Dokumente, Tags, Korrespondenten und Dokumenttypen ansehen und hinzufügen dürfen, außerdem Dokumente ändern, und sie löschen, wenn das Ziel frühere Dateien ersetzt.

**Tags**, **Korrespondent** und **Dokumenttyp** werden bei jedem neuen Dokument gesetzt. Was es noch nicht gibt, wird angelegt. Paperless-ngx verarbeitet eine Datei eine Weile, deshalb kann es einige Minuten dauern, bis ein Protokoll als archiviert gilt.

### Platzhalter

Ordner, Dateinamen, Titel, Tags, der Korrespondent und der Dokumenttyp können diese Platzhalter enthalten:

| Platzhalter | Beispiel |
| --- | --- |
| `{type}` | `Vorstand`, der Name der Sitzungsart |
| `{year}`, `{month}` | `2027`, `01`, aus dem Datum der Sitzung |
| `{date}` | `2027-01-05` |
| `{protocol}` | `vorstand-2027-01-05`, wie in der Adresse des Protokolls |

Mit den Ordnern `{type}/{year}` und dem Dateinamen `{date} {type}` liegt ein Protokoll unter `Vorstand/2027/2027-01-05 Vorstand.pdf`. Bekämen zwei Protokolle denselben Namen, bekommt das zweite zusätzlich sein `{protocol}`. Zeichen, die manche Systeme in Namen nicht erlauben, etwa `:`, werden zu `-`.

### Interne Teile

Ein Ziel bekommt die öffentliche Fassung eines Protokolls. Wählst du die **vollständige Fassung mit internen Teilen**, können alle sie lesen, die das Archiv öffnen können, denn die Zugriffsregeln von Tingbok gelten dort nicht. Wer eine Sitzungsart verwaltet, sieht eine Warnung, sobald ein solches Ziel gewählt ist.

### Dienste in einem privaten Netz

Tingbok ruft nur öffentliche Adressen mit `https://` auf. Hat dein Archiv eine private Adresse, etwa ein Paperless-ngx neben Tingbok, nennt der Betrieb der Instanz es in der Umgebungsvariablen `ARCHIVE_ALLOW_PRIVATE`:

| Wert | Bedeutung |
| --- | --- |
| `cloud.lan` | Dieser Host darf eine private Adresse haben. |
| `http://paperless:8000` | Ebenso, und er darf ohne Verschlüsselung aufgerufen werden. |
| `*` | Jede private Adresse darf aufgerufen werden. |

Mehrere Einträge werden mit Kommas getrennt.

### Wenn eine Datei nicht ankommt

Antwortet ein Ziel nicht oder lehnt es eine Datei ab, versucht Tingbok es erneut: insgesamt neunmal in etwa zwei Stunden, mit immer längeren Pausen. Danach gilt die Datei als fehlgeschlagen, und die ganze Administration bekommt **eine Mail zu diesem Ziel**, nicht eine zu jedem Protokoll. Mails brauchen das Plugin **E-Mail**.

Die Liste **Dateien, die nicht angekommen sind** zeigt, was wartet oder fehlgeschlagen ist, mit dem Grund. Ist das Problem behoben, wähle beim Ziel **Erneut versuchen**. Die nächste Mail kommt erst, wenn das Ziel wieder funktioniert und danach noch einmal ausfällt.

### Ein Ziel entfernen

Dort wird nichts mehr abgelegt, und wartende Dateien werden nicht gesendet. Was im Archiv liegt, bleibt dort.
