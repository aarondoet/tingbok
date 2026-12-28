---
title: Import
order: 12
audience: admin
---

# Import

Mit dem Plugin **Import** holen Administratoren Protokolle in diese Instanz: solche einer anderen Tingbok-Instanz und Mitschriften, die als Markdown-Dateien vorliegen. Öffnen Sie **Protokolle importieren** in der Navigation.

## Was Sie importieren können

- **Das ZIP eines Protokolls**, über **ZIP herunterladen** auf seiner Seite. Nehmen Sie die interne Fassung, wenn Sie dürfen: Der öffentlichen fehlen die internen Teile.
- **Das ZIP eines Datenexports** einer ganzen Instanz (siehe [Datenexport](/docs/data-export)). Das Plugin nimmt daraus die Protokolle mit ihren Anhängen. Sitzungsarten, Personen, Gruppen, Einstellungen und Konten werden nicht importiert.
- **Markdown-Dateien** (`.md`), eine je Sitzung, einzeln gewählt, als Ordner oder in einem ZIP.

Sie können mehrere Dateien auf einmal wählen, auch einen Ordner mit einem entpackten Export.

Wählen Sie immer nur Dateien **einer Instanz auf einmal**. Ihre Nummern für Personen, Anträge und Aufgaben bedeuten auf jeder anderen etwas anderes, Dateien zweier Instanzen würden also vermischt. Ein zweiter Datenexport wird deshalb weggelassen.

## Die Vorschau

Importiert wird erst, wenn Sie den Knopf drücken. Bis dahin zeigt die Seite, was sie gefunden hat:

- **Zu importierende Protokolle:** Entfernen Sie das Häkchen bei denen, die Sie nicht wollen.
- **Daten:** Eine Markdown-Datei nennt ihr Datum im Kopf (`date: 2026-01-05`) oder in ihrem Namen (`2026-01-05 Vorstand.md`). Für alle anderen geben Sie es hier ein.
- **Sitzungsarten:** Wählen Sie, wohin die Protokolle jeder Art in den Dateien gehören. Eine Art mit demselben Namen wird vorgeschlagen. Sie müssen darin Protokolle anlegen dürfen.
- **Personen:** siehe unten.
- **Status nach dem Import:** geplant, läuft oder Entwurf.

Dateien, die sich nicht lesen lassen, stehen mit dem Grund in einer Liste. Sie halten die anderen nicht auf.

## Personen in Anwesenheitslisten

Anwesenheitslisten nennen Personen oft mit einer Nummer wie `P-12`, und die gehört auf dieser Instanz jemand anderem. Die Seite listet diese Personen auf, und Sie geben an, wer sie sind:

- Wer hier **dasselbe Kürzel** hat, wird vorgeschlagen. Kürzel kennt nur ein Datenexport.
- Mit **Jemand anderes** suchen Sie die Person.
- **Neuer Gast** legt einen Gast mit dem Namen aus den Dateien an. Gäste können Sie später mit anderen Personen zusammenführen.
- **Weglassen** entfernt die Person aus der Liste. Das Ergebnis nennt, wer fehlt. Gäste bleiben mit ihrem Namen in der Liste.

Kommen die Dateien von dieser Instanz selbst, behalten alle ihre Nummer, und die Seite fragt nichts. Kürzel in einer Liste, etwa `anna`, bleiben, wie sie sind.

## Was sich im Text ändert

Der Text kommt an, wie er war, mit diesen Ausnahmen:

- **Anträge und Aufgaben bekommen neue Nummern.** Verweise darauf folgen, auch zwischen Protokollen desselben Imports. Ein Verweis auf einen Antrag oder eine Aufgabe, die nicht in den Dateien ist, wird zu normalem Text.
- **Ein Block „nächste Sitzung“, dessen Datum vorbei ist, wird zu einer Textzeile**, damit dafür kein Protokoll geplant wird. Eine Sitzung, die noch kommt, bleibt und wird wie üblich geplant.
- **Das Datum** ist das aus der Vorschau.

In Markdown-Dateien werden Bilder und andere Dateien, auf die der Text mit einem relativen Pfad verweist, zu Anhängen. Sie sind intern; ändern Sie das im Protokoll, wo es nötig ist.

## Welchen Status Sie wählen

Ein Import **veröffentlicht nie**. Er verschickt keine Mails über neue Protokolle und ergänzt nichts in Feeds. Veröffentlichen Sie ein Protokoll auf seiner eigenen Seite.

- **Geplant:** Es passiert noch nichts. Das ist die sichere Wahl.
- **Läuft** und **Entwurf:** Offene Aufgaben werden aktiv, und die Verantwortlichen bekommen Erinnerungen per Mail, auch zu längst vergangenen Fristen. Schließen Sie alte Aufgaben vorher ab, oder wählen Sie **Geplant**.

Schreibt eine Sitzungsart ihre Sitzungen in einen Kalender, erscheinen dort auch importierte Protokolle, mit jedem Status.

## Wenn etwas schiefgeht

Lassen Sie die Seite geöffnet, bis der Import fertig ist. Bricht er ab oder schlagen einzelne Protokolle fehl, drücken Sie **Fehlgeschlagene noch einmal versuchen**, oder wählen Sie dieselben Dateien noch einmal: Der Import geht dort weiter, wo er aufgehört hat, und nichts wird doppelt importiert. Ein fertiges Protokoll ändert ein späterer Import nie. Wenn Sie es löschen, können Sie es noch einmal importieren.

Eine andere Datei derselben Markdown-Mitschrift gilt als neu, wenn ihr Text anders ist.

Ein Anhang wird weggelassen, wenn diese Instanz seine Art oder Größe nicht erlaubt, und das Ergebnis nennt ihn.

## Für Betreiber

- Uploads begrenzt `BODY_SIZE_LIMIT`, ohne Angabe 512 KB. Erhöhen Sie es für die Zeit des Imports, wenn Anhänge größer sind, zum Beispiel auf `30M`. Zusätzlich gelten die Grenzen der Instanz für Anhänge.
- Der Browser entpackt die Dateien und schickt sie nacheinander, ein Datenexport jeder Größe funktioniert also. Ein Text darf bis zu 350 KB haben.
- Ein Import nimmt bis zu 2.000 Protokolle. Entpacken Sie einen größeren Export, und wählen Sie seine Ordner nacheinander. Verweise zwischen Protokollen folgen nur innerhalb desselben Imports.
- Die Seite braucht JavaScript und eine Adresse mit `https:`.
