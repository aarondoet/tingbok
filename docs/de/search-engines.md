---
title: Suchmaschinen und Linkvorschauen
order: 30
audience: admin
---

# Suchmaschinen und Linkvorschauen

Von außen erreichbar sind nur öffentliche Seiten: die veröffentlichten Protokolle von Sitzungsarten, die das Lesen ohne Anmeldung erlauben, und die öffentlichen Seiten von Plugins. Alles andere, auch diese Dokumentation, bittet Suchmaschinen immer, fernzubleiben.

## Was aufgenommen werden darf

Drei Einstellungen entscheiden, ob Suchmaschinen eine öffentliche Seite aufnehmen dürfen. Es gilt die genaueste, die gesetzt ist:

| Einstellung | Wo | Wer sie ändern darf |
| --- | --- | --- |
| Dieses Protokoll | **Suchmaschinen** auf der Seite des Protokolls, auch nach der Veröffentlichung | Redaktion |
| Die Sitzungsart | **Suchmaschinen** in ihren Einstellungen | Verwalten |
| Die Instanz | `SEO_NOINDEX` in der Konfiguration | Der Betrieb |

**Wie der Sitzungstyp** und **Wie die Instanz** geben die Frage weiter. Ist nirgends etwas gesetzt, dürfen öffentliche Seiten aufgenommen werden. Die Seite zeigt immer, was gilt und warum, und auch der Dialog zum Veröffentlichen sagt es.

## Was Verbergen bewirkt

Eine verborgene Seite sagt Suchmaschinen, dass sie sie nicht aufnehmen und ihren Links nicht folgen sollen. Das gilt auch für ihr PDF und ihre öffentlichen Anhänge, und in der Sitemap fehlt sie. Die Änderung gilt sofort.

Verbergen ist eine Bitte, kein Schloss. Die großen Suchmaschinen halten sich daran, aber wer die Adresse hat, kann die Seite weiterhin öffnen. Soll ein Protokoll unter den Angemeldeten bleiben, schalte das Lesen ohne Anmeldung für seine Sitzungsart aus.

`robots.txt` erlaubt verborgene Seiten trotzdem. Das ist Absicht: Eine Suchmaschine muss eine Seite öffnen, um zu sehen, dass sie sie nicht aufnehmen soll.

## Eine Seite aus einer Suchmaschine entfernen

Eine schon aufgenommene Seite verschwindet, wenn die Suchmaschine sie das nächste Mal besucht; das kann Tage oder Wochen dauern. So geht es schneller:

1. Stelle das Protokoll auf **Vor Suchmaschinen verbergen**, oder nimm die Veröffentlichung zurück.
2. Bitte die Suchmaschine, noch einmal nachzusehen. Google hat ein [Formular für veraltete Inhalte](https://search.google.com/search-console/remove-outdated-content), das alle nutzen können. Wer die Website betreibt, hat in der Google Search Console und in den Bing Webmaster Tools weitere Möglichkeiten.

Kopien, die andere gemacht haben, etwa Webarchive, müssen dort entfernt werden.

## Linkvorschauen

Teilt jemand den Link zu einem öffentlichen Protokoll in einem Chat, zeigt die Vorschau Titel, Datum, Sitzungsart und die Titel der Tagesordnungspunkte, interne Punkte unter ihrem öffentlichen Titel. Text aus dem Protokoll zeigt sie nie. Auch verborgene Seiten haben diese Vorschau.

Ein Link zu einer Seite, für die man sich anmelden muss, zeigt nur den Namen der Website und nie etwas über das Protokoll.

## Name, Bild und Symbol der Website

Sie stehen unter **Administration > Suchmaschinen und Teilen**: der Name der Website, eine Beschreibung, das Bild für Linkvorschauen (PNG oder JPEG, am besten 1200×630 Pixel) und das Symbol für den Browser-Tab. Die Seite zeigt auch, wie die Einstellung der Instanz gerade lautet und was in `robots.txt` steht.
