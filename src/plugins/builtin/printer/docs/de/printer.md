---
title: Drucken
order: 10
audience: user
---

# Drucken

Das Plugin **Drucken** druckt Protokolle und Beschlussblätter auf Druckern, die die Administration eingerichtet hat. Den Auftrag sendet der Server; dein eigenes Gerät braucht also keinen Druckertreiber. Wie die anderen mitgelieferten Plugins ist es beim ersten Start aktiviert; solange kein Drucker eingerichtet ist, sagt das der Druckdialog.

## Ein Protokoll drucken

Wähle auf der Seite des Protokolls **Drucken**. Im Dialog wählst du:

- den **Drucker**;
- die Zahl der **Kopien**, die **Seiten** und die **Farbe**. Das gilt nur, soweit die Administration es freigegeben hat; sonst gelten die Einstellungen des Druckers;
- die **Fassung**: die öffentliche, oder die interne, wenn das Protokoll interne Teile hat und du sie lesen darfst.

Ein veröffentlichtes Protokoll wird aus seinem gespeicherten PDF gedruckt. Vorher wird der aktuelle Text gedruckt, mit seinem Status als Wasserzeichen.

Mit dem Plugin **Anträge** druckt **Beschlussblatt drucken** unter einem Antrag dessen Beschluss.

## Einen Auftrag verfolgen

**Druckaufträge** in der Navigation listet deine Aufträge mit ihrem Status:

| Status | Bedeutung |
| --- | --- |
| Eingereiht | Der Auftrag wartet auf das Senden. Ist ein Drucker nicht erreichbar, wird es noch einmal versucht, insgesamt sechsmal. |
| Wird gesendet, Wird gedruckt | Der Drucker empfängt den Auftrag oder hat ihn angenommen. |
| Gedruckt | Der Drucker hat gemeldet, dass er fertig ist. |
| Vom Drucker abgebrochen, Abgebrochen | Der Auftrag wurde am Drucker beendet. |
| Nicht gedruckt | Der Auftrag ließ sich nicht senden, oder der Drucker hat ihn abgelehnt. |
| Status unbekannt | Die Verbindung brach ab, während der Auftrag gesendet wurde. |

**Ein Auftrag mit unbekanntem Status wird nie von selbst noch einmal gesendet**, denn er könnte gedruckt worden sein. Sieh zuerst am Drucker nach. **Erneut drucken** sendet das Dokument noch einmal und fragt vorher nach.

## Drucker einrichten

Administratorinnen und Administratoren fügen Drucker im Abschnitt **Drucker** der Plugin-Einstellungen hinzu:

1. Gib einen **Namen** und die **IPP-Adresse** ein, zum Beispiel `ipp://drucker.example.org/ipp/print` oder `ipps://…` für eine verschlüsselte Verbindung. Der Server, auf dem Tingbok läuft, muss sie erreichen können.
2. Wähle die Vorgaben für Seiten und Farbe.
3. Wähle, ob die Zahl der Kopien geändert werden darf und wie viele ein Auftrag höchstens haben kann.
4. Nenne die **erlaubten Gruppen**, wenn dort nicht alle drucken dürfen. Die Namen werden genau verglichen, wie in den Zugriffslisten der Sitzungsarten. Administratorinnen und Administratoren dürfen immer drucken.
5. Speichere und benutze dann **Verbindung prüfen** und **Testseite drucken**.

Mit **IPP-Attribut hinzufügen** bekommt ein Drucker besondere Einstellungen, die er versteht, zum Beispiel ein Ausgabefach. Sie werden mit jedem Auftrag dieses Druckers gesendet.

Tingbok spricht nur die Drucker an, die hier eingerichtet sind. Adressen selbst eingeben kann niemand sonst.

Ein Drucker mit einer privaten Netzadresse (etwa `192.168.…`) wird abgelehnt, solange die Betreiberin oder der Betreiber ihn nicht über die Variable `PRINTER_ALLOW_PRIVATE` zulässt. Eine `ipp://`-Adresse nutzt unverschlüsseltes HTTP, deshalb wird sie dort als `http://drucker.lan` genannt; bei `ipps://` genügt der Rechnername. Bis dahin meldet die Verbindungsprüfung den Drucker als nicht erreichbar.

## Berechtigungen

- **Protokolle drucken**: alle Angemeldeten, im Rahmen der erlaubten Gruppen eines Druckers. Zum Drucken braucht man das Recht, die gedruckte Fassung zu lesen.
- **Drucker verwalten**: Administratorinnen und Administratoren.

Jeder Druckauftrag steht im Prüfprotokoll.
