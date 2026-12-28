---
title: Office-Export
order: 10
audience: user
---

# Office-Export

Mit dem Plugin **Office-Export** lädst du ein Protokoll als Datei für Word (`.docx`) oder für LibreOffice und andere OpenDocument-Programme (`.odt`) herunter, etwa um mit dem Text weiterzuarbeiten.

## Ein Protokoll herunterladen

Die Links stehen neben **PDF herunterladen**, auf der Seite eines Protokolls und auf seiner öffentlichen Seite:

- **Für Word herunterladen**
- **Für LibreOffice herunterladen**

Wer die internen Teile lesen darf, bekommt auch Links zur **internen Fassung**. Es gelten die Regeln des PDFs: Wer ein Protokoll nicht lesen darf, kann es nicht herunterladen, und in der öffentlichen Fassung zeigt ein interner Teil nur seinen öffentlichen Titel.

Ein veröffentlichtes Protokoll liefert seinen veröffentlichten Text. Ein Entwurf liefert den Text, wie er gerade ist, mit dem Wort „Entwurf“ unter dem Titel.

## Einen Block herunterladen

Auch ein einzelner Antrag, ein Todo oder ein anderer Block mit ID hat eine Adresse. Keine Seite verlinkt sie, setze sie also selbst zusammen, nach der Adresse der Website:

`/api/v1/plugins/tingbok/office-export/protocols/<Protokoll>/blocks/<ID>/export.docx`

`<Protokoll>` ist der letzte Teil der Adresse der Protokollseite und `<ID>` die ID des Blocks, etwa `M-12`. Für OpenDocument endet die Adresse mit `export.odt`. Das ist immer die öffentliche Fassung.

## Wie die Datei aussieht

Die Datei enthält alles, was im PDF steht: Überschriften, Listen, Tabellen, Bilder, Anträge, Todos und die Abschnitte, die andere Plugins hinzufügen. Überschriften sind echte Überschriften, das Programm kann also eine Gliederung zeigen.

Sie sieht nicht aus wie das PDF. Sie verwendet die einfachen Formatvorlagen des Programms, die du dort ändern kannst. Diese Teile des PDFs fehlen:

- Farben, Schriften und Seitenlayout der PDF-Vorlage;
- die Kopf- und die Fußzeile mit den Seitenzahlen;
- der Rahmen um interne Teile. In der internen Fassung sind sie stattdessen eingerückt.

Was du in der Datei änderst, kommt nicht in das Protokoll zurück.

## Wenn ein Download fehlschlägt

- **„Dieses Dokument gibt es nicht, oder du darfst es nicht lesen“:** Prüfe die Adresse, oder melde dich an.
- **„Zu viele Downloads“:** Möglich sind 30 Dateien pro Minute für jede Person, ohne Anmeldung für jede Netzwerkadresse. Warte eine Minute.
- **„Das Dokument konnte nicht rechtzeitig erstellt werden“:** Das Protokoll ist sehr lang oder hat sehr große Bilder. Lade stattdessen das PDF herunter, oder verkleinere die Bilder.

## Für Administratoren

Das Plugin hat keine Einstellungen. Die Dateien erstellt [Pandoc](https://pandoc.org) 3.15, ein freies Programm (GPL), das der Image-Builder von dessen Release-Seite herunterlädt und mit dem Plugin in dein Image legt. Das Image wächst um etwa 180 MB.

Jede Instanz erstellt höchstens zwei Dateien gleichzeitig. Meist dauert eine Datei weniger als eine Sekunde, mit großen Bildern länger. Eine Umwandlung kann bis zu 1 GB Arbeitsspeicher brauchen, die meisten brauchen etwa 200 MB. Pandoc läuft ohne Zugriff auf das Netz, auf Dateien oder auf die Einstellungen der App und wird nach 30 Sekunden beendet.

Es gibt Fassungen für x64- und ARM64-Prozessoren.
