---
title: Kalender
order: 10
audience: user
---

# Kalender

Das Plugin **Kalender** verbindet Kalenderkonten, sendet die Termine der App (etwa Sitzungstermine und Fristen von Aufgaben) an sie und lässt jede Person wählen, welche Termine sie erhält. Andere Plugins nutzen es, um Termine zu senden; sonst spricht nichts in der App mit Kalenderservern.

## Deine Kalenderkonten

Öffne **Einstellungen → Kalender**, um ein Konto hinzuzufügen:

- **Dienst** erscheint, wenn ein Plugin weitere Kalenderdienste mitbringt. **CalDAV** gibt es immer; die meisten Kalenderserver verstehen es.
- Bei CalDAV trägst du **Name**, **Serveradresse** (eine `https://`-Adresse), **Benutzername** und **Passwort** ein. Das Passwort wird verschlüsselt gespeichert und nie wieder angezeigt; lass das Feld beim Bearbeiten leer, um das gespeicherte Passwort zu behalten.
- Andere Dienste fragen nach dem, was sie brauchen, oder schicken dich zur Anmeldung auf ihre eigene Seite. Dein Passwort gibst du dann dort ein, nicht in der App, und kommst danach zu deinen Einstellungen zurück. Der Rückweg gilt einmal und eine Stunde lang.
- **Verbindung testen** meldet dich an und zählt die Kalender, die das Konto erreicht, damit du die Einstellungen vor dem Speichern prüfen kannst.

Schaltet die Administration das Plugin eines Dienstes aus, bleiben seine Konten bestehen, aber bis zum Wiedereinschalten wird nichts gelesen oder gesendet.

Jeder Kalender eines Kontos hat zwei Schalter:

- **Termine aus diesem Kalender anzeigen** markiert einen Kalender, dessen Termine die App liest. Sie sind in der App nur lesbar und erscheinen unter **Meine nächsten Termine** (siehe unten).
- **Termine hierhin senden** erlaubt der App, Termine in den Kalender zu schreiben.

Ein Kalender ist dein **Standard**. Er muss Termine empfangen.

## Was du erhältst

Unter **Was du erhältst** siehst du jede Art von Terminen, die die App senden kann, etwa Sitzungstermine oder Aufgabenfristen. Schalte eine Art ein oder aus und wähle den Kalender, in den sie geht: **Mein Standardkalender** oder ein beliebiger Kalender, der Termine empfängt. Jede Art beginnt eingeschaltet oder ausgeschaltet, wie die App sie festlegt.

## Meine nächsten Termine

Das Dashboard zeigt **Meine nächsten Termine**: deine Termine der nächsten 14 Tage aus den Kalendern, die du anzeigen lässt. Wiederkehrende Termine erscheinen an jedem Tag, an dem sie stattfinden. Ein Termin, den jemand in einer Kalender-App geändert hat, ist als *Im Kalender geändert* markiert. Die App holt Änderungen von den Kalenderservern höchstens alle fünf Minuten ab, und nur, wenn die Kopie eines Kalenders älter ist und jemand die Liste öffnet. Ein nicht erreichbarer Kalenderserver lässt die letzte Kopie stehen. Termine eines gemeinsamen Kalenders, den die Administration anzeigt, sehen alle angemeldeten Personen.

## Einladungen

Wenn du einen Termin anlegst, kannst du andere einladen: Wähle **Personen und Gruppen** aus dem Personenverzeichnis und gib **Mailadressen** weiterer Personen ein, eine pro Zeile, auf Wunsch mit Namen. Eine Gruppe steht für die Mitglieder, die sie in diesem Moment hat. Alle bekommen eine Mail mit dem Termin als Kalenderdatei und Links zum Zusagen, Absagen oder für ein Vielleicht. Zum Antworten braucht niemand ein Konto: Der Link öffnet eine Seite mit dem Termin, und die Antwort zählt, sobald sie dort abgeschickt ist. Bis der Termin vorbei ist, lässt sie sich ändern.

Teilnehmende sehen ihre Namen und Antworten gegenseitig, aber nie die Mailadressen. Wer über eine Adresse ohne Namen eingeladen wurde, erscheint als *Gast*. Eine Person ohne Mailadresse bekommt keine Mail.

Die Seite **Termine** in der Navigation zeigt deine offenen Einladungen, die du dort beantworten kannst, und die kommenden Termine, die du erstellt hast, mit den bisherigen Antworten. Hast du ein Konto und einen Kalender, der Termine empfängt, wird ein Termin, zu dem du eingeladen bist, auch dort eingetragen, außer du sagst ab. Die Art **Termine, zu denen du eingeladen bist** unter **Was du erhältst** schaltet das ab.

Ein anderes Datum, eine andere Uhrzeit, ein anderer Ort oder Titel geht allen als Änderung zu, ein abgesagter Termin als Absage. Ändern sich Datum oder Uhrzeit, werden alle erneut gefragt. Die Schaltflächen, die manche Mailprogramme zu einer Einladung zeigen, erreichen die App nicht; nutze die Links.

Einladungen brauchen einen eingerichteten Mailversand. Bis dahin bekommt niemand eine Mail, aber die Seite **Termine** zeigt die Einladungen. Du kannst je Stunde 20 Termine anlegen, die über Adressen einladen.

## Termine, die sich wiederholen

Setze im Formular eines neuen Termins das Häkchen bei **Der Termin wiederholt sich**, um eine Serie daraus zu machen: jeden Tag, jede Woche, jeden Monat oder jedes Jahr, in einem größeren Abstand, ohne Ende, bis zu einem Datum oder für eine Anzahl von Terminen. Die Serie beginnt mit dem eingetragenen Beginn, und das Formular zeigt ihre ersten Termine. In deinem Kalender ist sie ein Termin, der sich wiederholt. Die Uhrzeit bleibt bei der Zeitumstellung gleich.

## Deine Termine ändern und absagen

Die Seite **Termine** zeigt die kommenden Termine, die du erstellt hast. **Termin ändern** öffnet das Formular mit den jetzigen Angaben, **Termin absagen** sagt ihn ab. Bei einer Serie wählst du, welche Termine du meinst:

- **Nur dieser Termin** ändert oder streicht einen Termin. Die anderen bleiben, wie sie sind.
- **Dieser und alle folgenden** beendet die Serie vor diesem Termin und beginnt mit deinen Änderungen eine neue. Die früheren Termine behalten ihre Angaben.
- **Die ganze Serie** ändert jeden Termin. Termine, die du vorher einzeln geändert hast, behalten, was an ihnen anders ist.

Ein einzelner Termin einer Serie hat keine eigenen Teilnehmenden: Alle sind zur ganzen Serie eingeladen, und eine Antwort gilt für alle ihre Termine. Nach einer Änderung bekommen alle Eingeladenen eine Mail, die sagt, wie sich die Serie wiederholt und welche Termine abweichen. Ändert sich ein einzelner Termin, bleiben die Antworten; wechselt die ganze Serie den Tag oder die Uhrzeit, werden alle erneut gefragt.

Ändern kannst du nur, was du in der App erstellt hast. Termine aus einem verbundenen Kalender lassen sich hier nur lesen; ändere sie in deiner Kalender-App. Umgekehrt wird eine Änderung, die du in einer Kalender-App an einem Termin der App machst, überschrieben, sobald sich der Termin hier ändert.

## Der Block Anstehende Termine

Ein Protokoll zeigt die Termine gemeinsamer Kalender mit einem Block, dessen Fence-Name `upcoming` (oder `calendar`) ist. Seine Kopfdaten legen den Zeitraum und die Kalender fest:

````markdown
```upcoming
range: P7D
from: protocol
calendars: [type]
max: 20
```
````

- `range` ist die Länge des Zeitraums als ISO-Dauer. Der Standard ist `P30D`.
- `from` ist der Beginn des Zeitraums: `protocol` (das Datum des Protokolls, der Standard), `now` oder ein Datum wie `2027-03-01`.
- `calendars` nennt gemeinsame Kalender über ihre ID. `type` steht für den gemeinsamen Kalender der Besprechungsart. Ein Block zeigt nur gemeinsame Kalender: Ein Block, der deinen eigenen Kalender nennt, wird beim Speichern oder Veröffentlichen abgelehnt.
- `max` begrenzt die Anzahl der gezeigten Termine.

Solange das Protokoll ein Entwurf ist, zeigt der Block seine Termine live. **Jetzt erfassen** schreibt die aktuelle Liste in den Text des Blocks; Speichern oder Veröffentlichen des Entwurfs erfasst sie erneut. Ein veröffentlichtes Protokoll zeigt die Liste so, wie sie erfasst wurde. **Termin hinzufügen** legt einen Termin in einem gemeinsamen Kalender an; der neue Termin erscheint sofort im Block.

## Dein Kalender-Feed

Unter **Kalender-Feed** auf deiner Kalenderseite erhältst du einen Abo-Link für eine Kalender-App, die Abonnements lesen kann. Dafür brauchst du kein eigenes Kalenderkonto. Der Feed listet die Termine, die du erhältst: die, die dir, einer deiner Gruppen oder allen genannt sind, für die Arten, die du eingeschaltet hast. Termine deiner anderen Kalender sind nicht enthalten.

Der Link wird einmal angezeigt, wenn du ihn erstellst oder erneuerst. Kopiere ihn dann: Ein `webcal://`-Link öffnet sich in den meisten Kalender-Apps, die `https://`-Adresse darunter funktioniert überall sonst. **Link erneuern** ersetzt den Link, der alte funktioniert sofort nicht mehr. **Feed ausschalten** tut dasselbe und lässt keinen Feed übrig. Kalender-Apps aktualisieren ein Abo in ihrem eigenen Takt.

Ein entfernter Termin folgt der Einstellung der Administration: er fehlt, oder er bleibt als abgesagt stehen. Termine gemeinsamer Kalender sind nicht in persönlichen Feeds; das Team erhält sie über den gemeinsamen Kalender.

## Gemeinsame Kalender (Administration)

Unter **Einstellungen → Kalender** können Administrierende **gemeinsame Konten** für Team-Kalender hinzufügen, mit denselben Einstellungen wie ein persönliches Konto, und deren Kalender als Empfänger von Terminen markieren.

Administrierende legen außerdem fest, was geschieht, **wenn ein Termin entfernt wird**: aus den Kalendern löschen, oder behalten und als abgesagt markieren (`STATUS:CANCELLED`). Das Behalten lässt eine Spur des Termins bei den Personen, die ihn erhalten haben.

Alle, die eine Sitzungsart verwalten, können auf deren Seite unter **Kalender** ihren **Gemeinsamen Kalender** wählen: den Team-Kalender, der die Termine dieser Art für alle Mitglieder des Teams erhält, etwa ihre Sitzungen. Gewählt werden kann nur ein Kalender eines gemeinsamen Kontos, der Termine empfängt. Eine Sitzungsart ohne einen solchen Kalender sendet nichts an einen gemeinsamen Kalender.

Ändert sich die Auswahl, ziehen die Termine der Sitzungsart ab heute in den neuen Kalender um: Sie werden dort eingetragen und aus dem alten entfernt, wie es die Einstellung für entfernte Termine vorgibt. Vergangene Termine bleiben, wo sie sind. Der Bereich braucht JavaScript und wird mit der Schaltfläche **Einstellungen speichern** der Sitzungsart gespeichert.

## So bleiben Termine aktuell

Ein Termin, den die App sendet, wird pro Kalender einmal geschrieben und danach an Ort und Stelle aktualisiert; eine Änderung ersetzt also denselben Kalendereintrag und erzeugt keine Dublette. Ändert die App einen Termin, überschreibt sie jede Bearbeitung, die jemand in einer Kalender-App an diesem Eintrag vorgenommen hat. Bearbeitungen in einer Kalender-App ändern nie die Sitzung oder die Aufgabe, aus der der Termin stammt.

Hat jemand einen Eintrag in einer Kalender-App geändert, ersetzt die Fassung der App diese Änderung, und der Termin ist bis zum nächsten Schreiben des Termins als *Im Kalender geändert* markiert. Ein Eintrag, der auf dem Server entfernt wurde, wird bei der nächsten Änderung neu geschrieben.

**Alle erneut senden** (Administrierende) sendet jeden Termin noch einmal, etwa nachdem ein Server ersetzt wurde.

## Serveradressen

Das gilt für CalDAV; bei einem anderen Dienst legt dessen Plugin fest, mit welchen Hosts es spricht. Eine Serveradresse des Kalenders muss eine `https://`-Adresse ohne Benutzernamen sein, und ihr Host darf nur auf öffentliche Adressen auflösen. So kann die Instanz nicht genutzt werden, um ihr eigenes internes Netz zu erreichen. Eine Administrierung kann private Adressen erlauben, etwa einen Kalenderserver im lokalen Netz, indem sie den Host in `CALDAV_ALLOW_PRIVATE` nennt, etwa `CALDAV_ALLOW_PRIVATE=kalender.lan`, oder jede private Adresse mit `CALDAV_ALLOW_PRIVATE=*` erlaubt. Eine einfache `http://`-Adresse wird nur für einen Host angenommen, den die Administrierung mit einem `http://`-Eintrag nennt, etwa `CALDAV_ALLOW_PRIVATE=http://kalender.lan`, denn das Passwort geht dann unverschlüsselt hinaus.

## Für andere Plugins

Plugins schreiben Termine über die Exporte von `builtin:calendar`:

- `registerSourceKind` meldet eine Art von Terminen (mit Bezeichnung und der Angabe, ob sie standardmäßig eingeschaltet ist), damit Personen sie wählen können. Rufe es in `ctx.plugins.extend` auf, damit jede Instanz die Art kennt.
- `upsertEvent` schreibt einen Termin mit einem stabilen Quellschlüssel, seinem Titel, Beginn und Ende als Wanduhr-Datum und -Uhrzeit, Ort, Beschreibung, Status, Erinnerungen und seiner Zielgruppe: Benutzende, Gruppen, alle oder der gemeinsame Kalender. Der gemeinsame Kalender ist der der Sitzungsart, die der Kontext des Termins nennt, oder der Sitzungsart des Protokolls, das er nennt. Erneutes Schreiben desselben Termins aktualisiert ihn. Lehnt ein anderes Plugin den Termin ab, wird er entfernt, und `refused` enthält den Grund.
- `attendees` eines Termins sind Personen über ihre `personId` oder andere über ihre `address`, auf Wunsch mit `name`. Wer beim nächsten `upsertEvent` fehlt, wird von der Liste genommen und erfährt es. `attendeesOf` nennt sie mit ihren Antworten, und das Ereignis `builtin:calendar/attendee.replied` meldet jede neue Antwort. Ohne Angaben in der Zielgruppe (`audience`) erhalten nur die Teilnehmenden den Termin.
- `recurrence` macht aus einem Termin eine Serie, bei `upsertEvent` und `createEvent`: eine Regel (`rule`) wie `FREQ=WEEKLY;BYDAY=MO` und `exceptions`, die Termine, die ausfallen oder etwas anderes sagen. `@tingbok/plugin-sdk/recurrence` liest und schreibt Regeln. Eine Regel hat `FREQ`, `INTERVAL`, `BYDAY`, `BYSETPOS` und `UNTIL` (ein Datum) oder `COUNT`; alles andere wird abgelehnt.
- `removeEvent` entfernt einen Termin über seinen Quellschlüssel. Seine Teilnehmenden erfahren, dass er abgesagt ist, außer mit `{ notify: false }`.
- `registerProvider` ergänzt einen Kalenderdienst neben CalDAV. Die Plugin-Anleitung beschreibt es unter „Ein Kalenderdienst“.
- `createEvent` legt einen Termin in einem Kalender an, für denjenigen, für den dein Code handelt: Eine Person braucht das Recht, Termine anzulegen, und einen Kalender, in den sie schreiben darf; auf Systemebene ist es jeder Kalender, der Termine empfängt. Auch er kann `attendees` haben. Die Antwort enthält den Schlüssel des Termins, für `attendeesOf` und die folgenden Funktionen.
- `getEvent` liefert einen Termin, den `createEvent` oder das Formular angelegt hat, `listDates` seine kommenden Termine, und `changeEvent` und `cancelEvent` ändern ihn: als Ganzes, oder bei einer Serie einen Termin (`scope: "this"`) oder einen mit allen folgenden (`scope: "following"`). `at` nennt den Termin über den Beginn, den die Regel ihm gibt, auch wenn er verschoben wurde. Eine Person erreicht nur, was sie selbst erstellt hat. Entsteht durch eine Änderung eine neue Serie, enthält die Antwort deren Schlüssel.

Eine Erinnerung ist eine Anzahl von Minuten vor dem Beginn (`reminders: [{ minutesBefore: 30 }]`, höchstens vier Wochen). Die Kalender-App derjenigen, die den Termin erhalten, zeigt sie an; ein ganztägiger Termin beginnt um Mitternacht. Viele Kalender-Apps ignorieren die Erinnerungen eines abonnierten Feeds.

Ein Handler von `builtin:calendar/event.before-write` sieht jeden Termin, bevor er geschrieben wird, mit dem Plugin, das ihn schreibt: die von `upsertEvent` und `createEvent` und die, die jemand in das Formular des Kalenders einträgt. Er ändert Titel, Zeiten, Angaben, Erinnerungen, Teilnehmende und bei `upsertEvent` die Zielgruppe oder lehnt den Termin mit einem Grund ab. Er sieht den Termin in der neuen Fassung wieder, sobald dessen Plugin ihn schreibt oder die Person, die ihn erstellt hat, ihn ändert, und beide Teile, wenn eine Serie geteilt wird. Ein Handler muss für denselben Termin also dasselbe antworten. Bei einer Serie enthält `recurrence` die Regel und die abweichenden Termine.

Die Komponente `CalendarPicker` bietet einem Plugin eine Kalenderwahl; `EventForm`, `EventList` und `CalendarBadge` zeigen Termine an und legen sie an. Diese Komponenten brauchen das Plugin Kalender; ohne es sollte das nutzende Plugin sie ausblenden.
