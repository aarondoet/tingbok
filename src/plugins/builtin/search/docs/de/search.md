---
title: Suche
order: 10
audience: user
---

# Suche

Das Plugin **Suche** findet Protokolle, Anhänge, Aufgaben, Anträge und Personen in einer Suche. Es ist beim ersten Start aktiviert. Die anderen Plugins arbeiten genauso ohne es; ohne Suche wird nichts indexiert, und die Suchseiten werden nicht angeboten.

## Suchen

Gib Wörter in das Suchfeld der Navigation ein, oder öffne **Suche** und nutze dort das Formular. Die Ergebnisse zeigen die Art (Protokoll, Anhang, Aufgabe, Antrag, Person, Gruppe), den Titel, einen Auszug mit markierten Treffern, das Datum und Kennzeichen wie „Entwurf“ oder „Archiviert“.

Die Suche versteht einige Operatoren:

- `"Haushalt Plan"` findet die genaue Wortfolge.
- `Garten or Schuppen` findet eines der beiden Wörter.
- `Schuppen -Farbe` schließt Ergebnisse mit `Farbe` aus.

Ohne Wörter kannst du auch nur mit einem Filter suchen, zum Beispiel alle offenen Aufgaben. Die Ergebnisse kommen seitenweise, je 20.

## Filter

Wähle eine oder mehrere Arten, eine Sitzungsart und einen Datumsbereich. Ist genau eine Art gewählt, erscheinen auch deren Filter, etwa der Status einer Aufgabe oder das Ergebnis eines Antrags. Die Zahlen neben den Arten zeigen, wie viele Ergebnisse jede Art zur aktuellen Suche hat.

## Was eine Leserin oder ein Leser findet

Die Suche zeigt nur, was du lesen darfst:

- Protokolle, Anhänge und ihre internen Teile findet nur, wer die internen Teile der Sitzungsart lesen darf. Wer diese Berechtigung nicht hat, sieht nie internen Text, seine Auszüge oder seine Zahlen.
- Aufgaben und Anträge folgen derselben Regel: Eine Aufgabe, die nur in einem internen Teil vorkommt, findet nur, wer interne Teile lesen darf.
- Personen und Gruppen findet jede angemeldete Person über Anzeigename und Kennung. E-Mail-Adressen und Notizen werden nie indexiert. Die Karte einer Person ist nur für Personen mit Verwaltungsrecht ein Link.
- Ein Ergebnis ist nur dann ein Link, wenn du seine Seite öffnen darfst.

## Anonyme Suche

Ist die anonyme Suche eingeschaltet, können Besucherinnen und Besucher der öffentlichen Seiten die veröffentlichten Protokolle von Sitzungsarten durchsuchen, die anonymes Lesen erlauben. Das Suchfeld erscheint dann im öffentlichen Kopfbereich. Dort sind nur Text, Sitzungsart und Datum verwendbar; die Ergebnisse führen zu den öffentlichen Seiten. Die öffentliche Suchseite wird von Suchmaschinen nicht indexiert. Die Suchen pro Minute einer Besucherin oder eines Besuchers werden nach der Adresse gezählt, von der sie kommen.

## Für Administratorinnen und Administratoren

Der Abschnitt **Suche** der Plugin-Einstellungen zeigt, wie viele Einträge jede Art hat und wann der Index zuletzt neu aufgebaut wurde. **Index neu aufbauen** baut den ganzen Index im Hintergrund neu auf; die Zahlen aktualisieren sich danach. Während des Neuaufbaus funktioniert die Suche weiter.

Anhänge werden nach ihrem Namen gefunden. Liest ein anderes Plugin den Text mancher Dateien, etwa von PDFs, werden sie auch danach gefunden, und zwar von allen, die die Datei herunterladen dürfen. Der Abschnitt zeigt dann, wie viele Anhänge gelesen wurden und wie viele sich nicht lesen ließen; ein Neuaufbau versucht diese erneut. Die Einstellungen begrenzen die Größe einer Datei (25 MB) und die Zeit zum Lesen (60 Sekunden). Wird das Plugin ausgeschaltet, werden seine Dateien nur noch nach ihrem Namen gefunden.

Alle, die einen Sitzungstyp verwalten, können seine **Sprache** im Abschnitt **Suche** auf der Seite des Sitzungstyps wählen; ohne Auswahl gilt die Standardsprache der Instanz. Eine Änderung bestimmt, wie seine Texte gestammt werden (Wortformen des Deutschen oder Englischen). Die Einträge werden im Hintergrund neu geschrieben, sodass die neue Sprache kurz nach der Änderung für alle Ergebnisse gilt.
