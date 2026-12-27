---
title: Videodienste für Plugin-Autoren
order: 60
audience: developer
---

# Videodienste für Plugin-Autoren

Andere Plugins können nutzen, was dieses anbietet. Gib `tingbok:online-meetings` als optionale Abhängigkeit an.

- `roomOf` sagt, wann der Raum einer Sitzung offen ist, für denjenigen, für den dein Code handelt.
- Das Ereignis `tingbok:online-meetings/meeting.joined` meldet jede Person, die in einen Raum geleitet wurde.
- `registerProvider` ergänzt einen Videodienst.

## Einen Videodienst ergänzen

`tingbok:online-meetings` hält Sitzungen auf Jitsi und BigBlueButton ab. Für jeden anderen Dienst registriere einen Anbieter in deinem Setup und noch einmal, wenn das Plugin später aktiviert wird:

```ts
ctx.plugins.get("tingbok:online-meetings")?.registerProvider({
	id: "rooms",
	label: m.service_name,
	isReady: async (typeId) => (await accountOf(typeId)) !== undefined,
	open: async (room) => createRoom(room.id, room.name),
	joinUrl: async (room, person) => linkFor(room.id, person.name, person.moderator),
});
```

- Ein Admin wählt den Dienst für jede Sitzungsart. Was deiner über eine Sitzungsart wissen muss, steht in den eigenen Einstellungen deines Plugins; `isReady` sagt, ob sie vollständig sind. Es wird für jede Sitzung einer Liste gefragt: Antworte aus deinen eigenen Daten und warte nie auf einen anderen Server. Ohne `isReady` ist der Dienst immer nutzbar.
- `open` läuft, wenn jemand beitritt, einmal für alle, die innerhalb weniger Sekunden beitreten. Es läuft mit den Rechten eines Besuchers: Nimm `ctx.asSystem`, um mehr zu lesen oder zu speichern. Lass es weg, wenn Räume von selbst öffnen.
- `joinUrl` läuft für die Person, die beitritt, und gibt den Link in den Raum zurück.
- Bei einem Fehler in einem von beiden werden die Leute gebeten, es noch einmal zu versuchen, und das Log zeigt die Fehlermeldung; lass Geheimnisse darin weg.
- `room.id`, `room.name`, `person.id` und `person.name` sind für den Dienst bestimmt. `room.protocolId`, `room.typeId` und `person.userId` sind zum Nachschlagen in Tingbok da: Sende sie nicht.
- Solange dein Plugin ausgeschaltet ist, haben die Sitzungen, die es nutzen, keinen Raum. Sie wechseln nie zu einem anderen Dienst.
