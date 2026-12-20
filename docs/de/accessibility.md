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
- **Touch:** Auf Touchscreens sind Schaltflächen, Felder und Links größer. Nur Links in einem Satz behalten die Größe des Textes.
- **Bewegung:** Animationen entfallen, wenn dein System das wünscht.
- **Sprache:** Die App gibt es auf Deutsch und Englisch, und jede Seite nennt ihre Sprache.
- **Lesen ohne JavaScript:** siehe [Erste Schritte](getting-started.md#ohne-javascript).

## Wie wir prüfen

Jede Änderung an Tingbok wird automatisch mit axe geprüft, einem Werkzeug, das häufige Barrieren findet: jede Komponente für sich und jede Seite, in beiden Darstellungen und beiden Sprachen, auf großen und kleinen Bildschirmen. Die Seiten, die ohne JavaScript funktionieren, werden auch ohne JavaScript getestet. Dieselben Tests messen die Größe jeder Schaltfläche, jedes Feldes und jedes Links. Eine Änderung, bei der etwas gefunden wird, wird nicht übernommen. Auch Tastaturbedienung und Fokus werden automatisch getestet.

Automatische Tests finden nur einen Teil aller Probleme. Deshalb prüfen wir die Editoren auch von Hand, nur mit der Tastatur. Die letzte Prüfung war im Dezember 2026.

## Was noch offen ist

- **Screenreader sind noch nicht ausprobiert.** Die Editoren wurden von Hand nur mit der Tastatur geprüft, noch nicht mit einem Screenreader; Ansagen können von den hier beschriebenen abweichen.
- **Breite Tabellen** lassen sich auf schmalen Bildschirmen und bei starker Vergrößerung nur durch seitliches Scrollen ganz lesen.
- **PDFs** sind nicht auf Barrierefreiheit geprüft. Die Seite eines Protokolls hat denselben Inhalt und ist mit einem Screenreader die bessere Wahl.
- **Eine unabhängige Prüfung** hat nicht stattgefunden.

## Wenn etwas für dich nicht funktioniert

Sag es denen, die diese Instanz betreiben, zum Beispiel deiner Administration; sie hilft auch bei Inhalten von Protokollen. Probleme mit der Software selbst kannst du in der [Problemliste des Projekts](https://github.com/aarondoet/tingbok/issues) melden. Schreib dazu, um welche Seite es geht, was du tun wolltest und welchen Browser und welche Hilfstechnik du benutzt.

Stand: Dezember 2026.
