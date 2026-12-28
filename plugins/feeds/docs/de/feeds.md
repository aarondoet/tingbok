---
title: Feeds
order: 10
audience: user
---

# Feeds

Das Plugin **Feeds** bietet die neu veröffentlichten öffentlichen Protokolle als Atom- und RSS-Feeds an. Alle können sie in einem Feedreader abonnieren und erfahren so von einem neuen Protokoll, ohne die Website zu besuchen.

## Abonnieren

Füge die Adresse der Website in deinen Feedreader ein: Die meisten finden den Feed selbst. Das funktioniert mit der Startseite, der Anmeldeseite und jedem öffentlichen Protokoll. Bei einem Protokoll kannst du zwischen dem Feed der ganzen Website und dem Feed seiner Sitzungsart wählen.

Fragt dein Feedreader nach der Adresse des Feeds, hänge eine von diesen an die Adresse der Website an:

| Feed | Adresse |
| --- | --- |
| Ganze Website | `/api/v1/plugins/tingbok/feeds/atom.xml` |
| Eine Sitzungsart | `/api/v1/plugins/tingbok/feeds/types/<Kurzname>/atom.xml` |

`<Kurzname>` ist der Kurzname der Sitzungsart, wie in den Adressen ihrer öffentlichen Protokolle (`/p/<Kurzname>/…`). Mit `rss.xml` statt `atom.xml` bekommst du denselben Feed als RSS 2.0. Nimm Atom, wenn dein Feedreader beides kennt.

Andere Plugins können eigene Feeds anbieten. Dein Feedreader findet sie auf dieselbe Weise.

## Was ein Feed enthält

Ein Feed nennt die zuletzt veröffentlichten Protokolle, das neueste zuerst. Jeder Eintrag enthält den Titel des Protokolls, das Datum der Sitzung und die Titel der Tagesordnungspunkte und verweist auf die öffentliche Seite. Interne Tagesordnungspunkte erscheinen mit ihrem öffentlichen Titel. Der Text des Protokolls, interne Teile und Anhänge stehen nie in einem Feed.

Ein Protokoll wird aufgeführt, wenn beides zutrifft:

- Es ist veröffentlicht, und seine Sitzungsart erlaubt das Lesen ohne Anmeldung;
- Suchmaschinen dürfen es aufnehmen. Ein Protokoll, das vor Suchmaschinen verborgen ist, durch seine eigene Einstellung, durch seine Sitzungsart oder für die ganze Website, steht auch nicht in den Feeds.

Wird eine Veröffentlichung zurückgenommen, verschwindet der Eintrag aus dem Feed. Wird das Protokoll wieder veröffentlicht, steht er erneut oben, und Feedreader zeigen ihn als geänderten Eintrag und nicht als zweiten. Was ein Feedreader schon abgerufen hat, kann er behalten.

Eine Änderung erreicht die Feeds nach wenigen Sekunden. Feedreader und Zwischenspeicher können einen Feed bis zu einer Minute lang behalten, und Feedreader fragen in ihrem eigenen Takt nach Neuem.

## Für Administratoren

Die Einstellungen stehen auf der Seite des Plugins in der Administration:

- **Sprache der Feeds:** die Sprache des erzeugten Textes, `en` oder `de`: der Name des Feeds, Datumsangaben und die Titel von Protokollen ohne eigenen Titel. Ein Feed ist für alle gleich und richtet sich deshalb nicht nach der Sprache der lesenden Person.
- **Einträge je Feed:** wie viele Protokolle ein Feed höchstens nennt, von 1 bis 200. Voreingestellt sind 50.

Der Name eines Feeds beginnt mit dem Namen der Website, den du unter **Administration > Suchmaschinen und Teilen** festlegst.

Verbirgt die Einstellung `SEO_NOINDEX` die ganze Website vor Suchmaschinen, sind die Feeds leer, ausgenommen Protokolle und Sitzungsarten, deren Aufnahme ausdrücklich erlaubt ist.
