---
title: Erklärung zur Barrierefreiheit
order: 90
audience: user
---

# Erklärung zur Barrierefreiheit

Alle sollen in Tingbok Protokolle lesen und schreiben können. Diese Seite sagt, was wir anstreben, wie wir es prüfen und was noch offen ist. Sie gilt für die Software Tingbok; für Texte, Bilder und Anhänge der Protokolle sind die verantwortlich, die sie schreiben.

## Unser Ziel

Tingbok soll die Web Content Accessibility Guidelines (WCAG) 2.2 auf Stufe AA erfüllen. Dazu gehört:

- **Tastatur:** Alles geht ohne Maus. Tagesordnungspunkte lassen sich zum Beispiel auch mit Schaltflächen verschieben statt nur durch Ziehen.
- **Screenreader:** Seiten haben Orientierungspunkte, eine Überschriftenstruktur und einen Link, der die Navigation überspringt. Änderungen wie „Alle Änderungen sind gespeichert“ werden angesagt.
- **Kontrast und Farbe:** Text ist in heller und dunkler Darstellung lesbar, und nichts wird allein durch Farbe mitgeteilt.
- **Touch:** Auf Touchscreens sind Schaltflächen und Felder größer.
- **Bewegung:** Animationen entfallen, wenn dein System das wünscht.
- **Sprache:** Die App gibt es auf Deutsch und Englisch, und jede Seite nennt ihre Sprache.
- **Lesen ohne JavaScript:** siehe [Erste Schritte](getting-started.md#ohne-javascript).

## Wie wir prüfen

Jede Änderung an Tingbok wird automatisch mit axe geprüft, einem Werkzeug, das häufige Barrieren findet: jede Komponente für sich und die Seiten in beiden Darstellungen und beiden Sprachen. Eine Änderung, bei der es etwas findet, wird nicht übernommen. Auch Tastaturbedienung und Fokus werden automatisch getestet.

Automatische Tests finden nur einen Teil aller Probleme. Für den Rest braucht es Menschen, die von Hand prüfen.

## Was noch offen ist

- **Die Editoren sind noch nicht vollständig von Hand geprüft.** Die Prüfung mit Screenreadern und nur mit der Tastatur ist vor der ersten Veröffentlichung der Software geplant.
- **PDFs** sind nicht auf Barrierefreiheit geprüft. Die Seite eines Protokolls hat denselben Inhalt und ist mit einem Screenreader die bessere Wahl.
- **Eine unabhängige Prüfung** hat nicht stattgefunden.

## Wenn etwas für dich nicht funktioniert

Sag es denen, die diese Instanz betreiben, zum Beispiel deiner Administration; sie hilft auch bei Inhalten von Protokollen. Probleme mit der Software selbst kannst du in der [Problemliste des Projekts](https://github.com/aarondoet/tingbok/issues) melden. Schreib dazu, um welche Seite es geht, was du tun wolltest und welchen Browser und welche Hilfstechnik du benutzt.

Stand: Dezember 2026.
