---
title: Plugins entwickeln
order: 20
audience: developer
---

# Plugins entwickeln

Ein Plugin lebt in einem eigenen Repository. Du entwickelst es neben einem Klon von Tingbok (dem *Host*), testest es ohne den Host und veröffentlichst es als Git-Tag, den Betreiber in ihr Image kompilieren ([Plugins installieren](installing-plugins.md)).

## Einen Arbeitsplatz einrichten

Du brauchst Git, **Node.js 26** (die genaue Version nennt `.node-version` im Host) und Docker. `<version>` ist das Tingbok-Release, das deine Instanz betreibt; das Plugin-SDK hat dieselbe Versionsnummer.

> Noch ist kein Release veröffentlicht. Folge bis dahin für die Schritte 1 und 2 dem Abschnitt [Vor dem ersten Release](#vor-dem-ersten-release).

1. **Klone den Host** und installiere ihn:

   ```sh
   git clone --branch v<version> https://github.com/aarondoet/tingbok.git
   cd tingbok
   npm ci
   docker compose -f docker-compose.dev.yml up -d
   cd ..
   ```

2. **Schreibe ein Plugin** daneben, aus der Vorlage des SDK:

   ```sh
   npx -p https://github.com/aarondoet/tingbok/releases/download/v<version>/plugin-sdk-<version>.tgz tingbok-plugin new acme:budget
   cd budget
   npm install
   npm run i18n
   npm run typecheck
   npm test
   git init
   ```

   Die ID ist `<namespace>:<name>`; der Namensraum gehört dir (`builtin` ist reserviert), und der Ordner heißt wie `<name>`. Der Befehl lehnt einen Ordner innerhalb eines Tingbok-Checkouts ab und ebenso einen, der schon Dateien enthält. Die Vorlage hat ein Manifest, einen Servereinstieg mit einer Aktion, einen Clienteinstieg mit einer Seite, Texte auf Englisch und Deutsch und einen Test.

3. **Trage das Plugin im Host ein**, in der von Git ignorierten Datei `tingbok/plugins.local.ts`:

   ```ts
   export default [{ path: "../budget" }];
   ```

4. **Starte den Host:**

   ```sh
   cd ../tingbok
   npm run dev
   ```

5. **Aktiviere das Plugin.** Ein neues Plugin ist zunächst deaktiviert. Öffne <http://localhost:5173/admin/plugins>, melde dich als Benutzer `admin` des simulierten Anmeldedienstes an (den `npm run dev` startet) und aktiviere es. Öffne dann seine Seite, <http://localhost:5173/x/acme/budget/hello>.

Die Entwicklungsdatenbank merkt sich die Wahl; das ist also je Plugin nur einmal nötig.

## Vor dem ersten Release

Das SDK-Archiv kommt aus einem GitHub-Release. Gibt es keines (oder willst du unveröffentlichte Änderungen am SDK ausprobieren), packe es aus dem Host. Klone in Schritt 1 ohne `--branch v<version>`. Dann, aus dem Ordner, der `tingbok/` enthält:

```sh
(cd tingbok && npm run pack -w @tingbok/plugin-sdk)
npx -p ./tingbok/build/sdk/tingbok-plugin-sdk-0.0.0.tgz tingbok-plugin new acme:budget
cd budget
npm install ../tingbok/build/sdk/tingbok-plugin-sdk-0.0.0.tgz
npm run i18n
npm run typecheck
npm test
git init
```

Nimm den Dateinamen, der in `build/sdk/` liegt. Weiter geht es mit Schritt 3 oben.

Das hinterlässt in der `package.json` des Plugins eine `file:`-Abhängigkeit, die `tingbok-plugin check` meldet und die ein Image-Build nicht installieren kann. Ersetze sie vor dem Commit durch die URL des Releases.

## Git sauber halten

Das Repository des Plugins enthält nur Dateien des Plugins: Quellen, Tests, `package.json`, `package-lock.json`, das README, `api.snapshot.json` und `.gitignore`. Es enthält nie eine Datei des Hosts, eine Umgebungsdatei, `.dev/` oder Build-Ergebnisse.

- Committe `package-lock.json`. Der Image-Builder installiert das Plugin daraus und lehnt ein Plugin ohne sie ab.
- Hänge vom SDK über die URL des Release-Archivs ab, nie über einen `file:`-Pfad in einen Host-Checkout; damit käme der Pfad eines einzelnen Rechners ins Repository.
- Committe `i18n.gen.*` nicht; die Dateien werden aus `messages/` erzeugt (die Vorlage ignoriert sie).
- Was ein Entwicklungslauf braucht, ignoriert Git im Host (`plugins.local.ts`, `.env.development.local`, `.dev/`, `build/`, `node_modules/`). Ein Update des Hosts gerät also nie mit einem Plugin in Konflikt.

`npx tingbok-plugin check`, ausgeführt im Ordner des Plugins, schlägt fehl, wenn der Ordner `plugins.local.ts`, `plugins.config.ts`, `.env*`, `.dev/` oder `build/` enthält, wenn eine Abhängigkeit ein `file:`-Pfad ist, wenn in `package.json` das Feld `tingbokPlugin` fehlt oder wenn eine Textdatei kein JSON-Objekt ist.

## Neuladen im Betrieb

`npm run dev` im Host braucht keinen Build-Schritt. Wenn du eine Datei eines Plugins speicherst:

| Geändert | Was geschieht |
| --- | --- |
| Das Manifest oder ein Text | Die Seite lädt mit den neuen Texten neu. |
| Der Clienteinstieg oder eine Komponente | Die offene Seite aktualisiert sich an Ort und Stelle; ihr Zustand bleibt, wo Svelte ihn behält. |
| Der Servereinstieg oder ein Servermodul, das er importiert | Sein `setup` läuft noch einmal, und seine Routen, Aktionen, Hooks und Jobs werden ersetzt. Eine laufende Anfrage endet mit dem alten Code. |
| Eine neue Migrationsdatei | Sie wird angewendet, wenn das Plugin das nächste Mal aktiviert wird oder der Host neu startet. |

Ein `setup`, das einen Fehler wirft, lässt das Plugin deaktiviert, bis die Datei repariert ist; der Fehler erscheint im Entwicklungs-Overlay.

Ein Neuladen räumt Timer und anderen Zustand im Prozess, den `setup` angelegt hat, nicht auf. Lass geplante Arbeit deshalb in der Job-Warteschlange und prüfe mit einem frischen `npm run dev`. Nur der Entwicklungsserver lädt neu; im Produktions-Build ist nichts davon enthalten.

## Mehrere Plugins in einem Host

Behalte einen Host und trage jeden Plugin-Ordner ein:

```ts
// plugins.local.ts, in the host
export default [{ path: "../budget" }, { path: "../printer/ipp" }];
```

Plugins dürfen voneinander und von den mitgelieferten abhängen, wie in der Produktion. Ein Repository kann mehrere Plugins in Unterordnern enthalten; einfacher ist ein Plugin je Repository. In der Entwicklung laden nur Einträge mit `path:`; Git-Verweise und npm-Pakete installiert der Image-Builder. Gelesen wird die Liste beim Start des Entwicklungsservers; starte ihn also neu, wenn du einen Eintrag ergänzt oder entfernst.

## Ein Plugin außerhalb dieses Repositorys entwickeln

Das SDK liegt in keiner Paket-Registry. Jedes GitHub-Release enthält das gepackte SDK, `plugin-sdk-<version>.tgz`, und dazu `plugin-sdk-<version>.tgz.sha256`. So prüfst du einen Download:

```sh
sha256sum -c plugin-sdk-<version>.tgz.sha256
```

Üblicherweise beginnst du mit der Vorlage (`tingbok-plugin new`). Von Hand richtest du ein Projekt so ein:

1. **Lege es an:** eine `package.json` mit dem Block `tingbokPlugin` (der ID des Plugins und seinen Einstiegspunkten), `manifest.ts`, `server.ts`, `client.ts` und `messages/<locale>.json` für `en` und `de`. Ein Plugin mit vielen Texten kann eine Sprache in Themendateien aufteilen, `messages/<locale>/<thema>.json` (beliebige Dateinamen und Tiefe): Alle Dateien einer Sprache werden zusammengeführt, und ein doppelt definierter Schlüssel wird als Warnung gemeldet.
2. **Installiere das SDK und seine Peer-Abhängigkeiten.** Die vorgeschriebenen installiert npm selbst; ergänze die optionalen (`typescript`, `vite`, `temporal-polyfill` und die Editor-Bibliotheken für `@tingbok/plugin-sdk/editor`), wenn du sie benutzt.
3. **Erzeuge das Textmodul:** `npx tingbok-plugin i18n` schreibt `i18n.gen.js` und seine Typen aus `messages/`. Führe es nach jeder Änderung an den Texten aus und bearbeite die Dateien nicht.
4. **Prüfe die Typen:** `npx svelte-check --tsconfig ./tsconfig.json`.
5. **Teste:** siehe unten.

Das SDK des Releases, für das dein Plugin gedacht ist, muss die `apiVersion` des Manifests erfüllen.

## Tests ohne den Host

`npm test` braucht weder einen Checkout des Hosts noch einen Build. Der Test der Vorlage (`tests/plugin.test.ts`) führt die Konformitätsprüfungen gegen ein echtes PostgreSQL 19 aus und rendert die Seite.

- Ohne `DB_NAME` wird für den Lauf ein PostgreSQL-Container gestartet (Docker).
- Sonst nennen die Variablen `DB_*` (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`) eine Wegwerfdatenbank. Ihr Benutzer muss Rollen und Schemas anlegen dürfen.

Das Testkit führt deine Plugins mit derselben Laufzeit aus wie die Anwendung: mit derselben Auflösung der Abhängigkeiten, derselben Bereitstellung der Schemas, denselben Rechten, Hooks und Serverstarts.

| Import | Was du bekommst |
| --- | --- |
| `@tingbok/plugin-sdk/testing` | `createTestHost`, `conformanceChecks`, `datasetChecks`, `databaseFromEnv` und `FakeClock`, dazu nachgebildete Dienste im Prozess, mit denen Plugins sprechen: `startFakePrinter` (IPP), `startFakeCaldav` (CalDAV), `startFakeMail` (ein SMTP-Server, der festhält, was er empfängt) und `startFakeBigBlueButton` (die Aufrufe `create` und `join` eines BigBlueButton-Servers). |
| `@tingbok/plugin-sdk/testing/vite` | `pluginTesting({})`, ein Vite-Plugin für Vitest, das den Komponenten des SDK ihre Texte gibt und das Stylesheet des Themes verarbeitet. |
| `@tingbok/plugin-sdk/runtime`, `/runtime/server`, `/runtime/database` | Die Laufzeit selbst, für Tests ihrer Teile (`/runtime/database` nur unter Node). |

**Texte in Tests.** Der Host kompiliert deine Texte. Ersetze `i18n.gen.js` in einem Test durch Verweise, die aus `messages/en.json` gebaut sind, wie es die Vorlage tut. Um eine Komponente auf dem Server zu rendern, rufe zuerst `setContextProvider` aus `@tingbok/plugin-sdk/i18n` auf, weil sonst der Host die Sprache in seinem Layout setzt.

**Ein Testhost** für Tests deines eigenen Verhaltens:

```ts
import { createTestHost, databaseFromEnv, type TestPlugin } from "@tingbok/plugin-sdk/testing";
import manifest from "./manifest.ts";
import server from "./server.ts";

const plugin: TestPlugin = { manifest, server };

const host = await createTestHost({
	plugins: [plugin],
	database: databaseFromEnv(process.env),
});
try {
	// host.order: the plugins that run, dependencies first.
	// host.failures: plugins that are enabled but could not start, with the reason.
	// host.action(id, name): a registered action, with its permission.
	// host.db(id): the plugin's own database handle, connected as its role.
	// host.exportsOf(id): the exports of a running plugin.
	// host.events and host.logs: what the plugin emitted and logged.
	// host.enqueued: the jobs the plugin enqueued. The queue does not run them.
	// await host.deliverEvents(): runs the `after` handlers of the recorded events.
} finally {
	await host.close();
}
```

`plugins` nennt jedes installierte Plugin; `enabled` nennt die aktivierten (standardmäßig alle). Ein Plugin, dessen Migrationen scheitern oder dessen `setup` einen Fehler wirft, steht wie in der Anwendung in `host.failures`. `migrations` eines Plugins ist der absolute Pfad seines Ordners mit den Drizzle-Migrationen.

**Uhren.** Übergib die Uhr, statt die Systemzeit zu lesen:

```ts
import { FakeClock } from "@tingbok/plugin-sdk/testing";

const clock = new FakeClock();
const host = await createTestHost({ plugins, database, clock, timeZone: "Europe/Berlin" });
```

Weitere nachgebildete Dienste gibt es noch nicht: Ein Plugin, das einen Dienst des Hosts nutzt, den das Release nicht hat (Mail, Drucker, Kalender), bekommt denselben Fehler wie in der Anwendung.

**Konformitätsprüfungen.** Jedes Plugin besteht sie; die Vorlage meldet sie an:

```ts
for (const check of conformanceChecks({
	plugins: [plugin /* and the plugins it depends on */],
	id: "acme:budget",
	database: () => databaseFromEnv(process.env),
})) {
	it(check.name, check.run);
}
```

Sie prüfen, dass

- das Manifest gültig ist und die eigene ID des Plugins nennt;
- sich die Abhängigkeiten des Plugins auflösen lassen und es läuft;
- jede erklärte Berechtigung ohne Konflikt registriert ist;
- `setup` jeden Hook-Punkt definiert, den das Manifest nennt;
- es sich mit jeder Abhängigkeit unterhalb, innerhalb und oberhalb ihres Versionsbereichs richtig verhält;
- eine zweite Bereitstellung keine Migration mehr anwendet;
- seine Datenbankrolle das eigene Schema und den Ausgang für Ereignisse erreicht und sonst nichts;
- seine Ereignisse ohne Fehler noch einmal zugestellt werden können;
- es kein Plugin liest, das es nicht als Abhängigkeit erklärt hat.

Die Prüfungen decken ab, was dieses Release umsetzt; ein späteres kann weitere bringen.

## Hook-Punkte des Kerns

Der Kern löst diese Punkte aus; ein Plugin meldet sich mit `ctx.hooks.before`, `after` oder `resolve` an (die Arten stehen in der Tabelle). Ein `before`-Handler läuft in der Transaktion der Operation, bevor sie schreibt: Er kann eine Teiländerung zurückgeben (sie werden der Reihe nach zusammengeführt) oder `HookAbort` mit einer Meldung werfen; das lehnt die Aktion mit dem Fehler `hook-aborted` und deiner Meldung ab. Ein `after`-Handler wird nach dem Commit über den Ereignisausgang zugestellt, auf irgendeiner Instanz und mindestens einmal; er muss also idempotent sein: Sein zweites Argument, `event`, hat eine `id`, die bei jeder Zustellung desselben Ereignisses gleich ist; speichere sie bei dem, was nur einmal geschehen darf. Ein Plugin, das nicht aktiviert ist, bekommt nichts. Das Datum in den Daten eines `after`-Ereignisses ist ISO-Text (`2026-12-24`, `2026-12-24T19:00:00`), weil der Ausgang JSON speichert.

**Der gemeinsame Hook-Kontext.** Jeder Aufruf eines Punkts (`hooks.run`) legt ein leeres, veränderliches Objekt `context` an. `before`-Handler bekommen es als zweites Argument und `wrap`-Handler als drittes; ein früher laufender Handler kann darin also Hilfen oder vorberechnete Werte für die folgenden ablegen. Anders als eine zurückgegebene Änderung wird der Kontext nie in die Nutzdaten übernommen; die Funktion, die ein `wrap`-Punkt umschließt, sieht ihn also nicht. Bei einem Aufruf mit beiden Arten (ein Punkt, der `before` und `wrap` erlaubt, ausgeführt mit `inner`) steht die Reihenfolge fest: erst alle `before`-Handler, dann die `wrap`-Handler, mit demselben Objekt. Handler für `after`, `resolve` und `collect` bekommen keinen Kontext. Die Handler laufen in der üblichen Reihenfolge (der Kern, dann die Plugins nach Abhängigkeiten, dann nach Priorität); ein Handler kann sich also auf die Werte der Plugins verlassen, von denen er abhängt. Ein Bibliotheks-Plugin typisiert seine Werte, indem es `HookContext` erweitert:

```ts
declare module "@tingbok/plugin-sdk" {
	interface HookContext {
		someValue?: number;
	}
}

ctx.hooks.before("protocol.create", (_payload, context) => {
	context.someValue = 5; // a later handler reads context.someValue
});
```

| Punkt | Art | Ausgelöst durch | Nutzdaten |
| --- | --- | --- | --- |
| `protocol.create` | before, after | das Anlegen eines Protokolls | `typeId`, `date`; eine `before`-Änderung darf `date` ändern (ein Datum, keine Uhrzeit). Das `after`-Ereignis ergänzt `protocolId` |
| `protocol.update-meta` | after | den Indexer, wenn sich der Termin in den Angaben geändert hat (`date` fehlt, wenn er entfernt wurde) | `protocolId`, `typeId`, `date?`. Einen `before`-Schritt gibt es nicht: Der Text ist schon gespeichert |
| `protocol.status-change` | after | jeden Statuswechsel eines Protokolls (Start, Kompilieren beim ersten Entwurf, Wiederöffnen, Veröffentlichen, eine gescheiterte Veröffentlichung und ihre Rücknahme) | `protocolId`, `from`, `to`. Das Ereignis heißt `core:protocol.status-change`; auch Webhooks bekommen es |
| `protocol.before-compile` | before | jedes Kompilieren eines Protokolls, auch das beim Veröffentlichen, vor dessen Transaktion | `protocolId`, `typeId`. Der Ort für Änderungen, die das Kompilieren lesen soll. Er läuft bei jedem Kompilieren wieder; mach ihn also wiederholbar |
| `protocol.compiled` | after | ein abgeschlossenes Kompilieren: Die IDs stehen im Text | `protocolId`, `typeId` |
| `protocol.before-publish` | before | den ersten Schritt des Veröffentlichens, vor dem Kompilieren | `protocolId`, `typeId`. Hier gehören Änderungen des Systems hin, die in den eingefrorenen Text sollen (das Kalender-Plugin hält hier seine Termine fest); ein Veto beendet das Veröffentlichen. Ein Handler, der den Text ändert, geht dafür über den Schreibweg der Zusammenarbeit |
| `protocol.publish` | before, after | das Veröffentlichen: `before` nach der Prüfung des Textes und bevor der Status zu `publishing` wechselt (ein Veto beendet es, das Protokoll bleibt ein Entwurf); `after` im Commit der Veröffentlichung | `protocolId`, `typeId`. Die Plugins für Aufgaben und Anträge nehmen in ihren `after`-Handlern die Entwurfskennzeichnung weg |
| `protocol.unpublish` | before, after | die Rücknahme einer Veröffentlichung | `protocolId`, `typeId`. Handler kennzeichnen die Einträge des Protokolls wieder als Entwürfe |
| `export.publish.extra` | before | das Veröffentlichen, wenn die PDFs entstehen | `protocolId`, `typeId`, `extras`: Füge Einträge `{ kind, filename, html }` hinzu; jede Seite wird unter der Content Security Policy des Exports gedruckt (kein Skript, kein Netz) und im Commit der Veröffentlichung als öffentlicher Export der angegebenen `kind` gespeichert |
| `export.pdf.section` | collect | jeder PDF-Export eines Protokolls | `protocolId`, `typeId`, `version` (`public` oder `internal`), `locale`; antworte mit einer Liste von `{ id, title?, html }`. Vorlagen drucken die Abschnitte als `sections`, die eingebaute nach der Tagesordnung. Die Seite führt kein Skript aus und lädt nichts aus dem Netz. Maskiere, was von Nutzenden kommt, und zeige interne Teile nur, wenn `version` gleich `internal` ist |
| `export.pdf.context` | before | jeder PDF-Export eines Protokolls | `protocolId`, `typeId`, `version`, `variables`: Gib `{ variables: { ...payload.variables, name: value } }` zurück, um Vorlagen eine Variable aus einfachen Daten zu geben. Die der App lassen sich nicht ersetzen |
| `export.pdf.block` | wrap | jeder Block eines Plugin-Typs in einem PDF | `protocolId`, `typeId`, `block` (sein `lang`), `attributes`, `body`, `version`; gib das HTML des Blocks zurück oder rufe `next()` für das der App auf. Für das HTML gelten die Regeln von `export.pdf.section` |
| `protocol.delete` | before, after | das Löschen eines Protokolls | `protocolId`, `typeId` |
| `document.before-store` | before | jede Änderung, die eine Person an den Editor schickt (nicht die eigenen Änderungen des Servers, etwa die Nummern des Indexers) | `protocolId`, `typeId`, `text` (der Text, der daraus entstünde). Ein geänderter `text` wird als weitere Änderung des Servers gespeichert; `HookAbort` lehnt die Änderung ab, sie bleibt dann im Editor ungespeichert |
| `document.indexed` | after | das Ende eines Indexlaufs | `protocolId`, `typeId`, `upToId` |
| `document.draft-saved` | after | Änderungen von Personen an einem Entwurf, sobald sie im Index sind. Änderungen von Plugins lösen es nicht aus; ein Handler, der ändert, startet sich also nicht selbst wieder | `protocolId`, `typeId` |
| `agenda.lock` | before | eine Regel, die gleich die Tagesordnung sperrt; `HookAbort` lässt sie offen | `protocolId`, `typeId` |
| `rule.fire` | before, after | eine fällige Regel einer Sitzungsart. `HookAbort` lässt ihre Aktion endgültig aus, und der Verlauf der Regel zeigt deine Meldung | `protocolId`, `typeId`, `ruleId` |
| `type.save` | before, after | das Speichern der Einstellungen einer Sitzungsart (`before` läuft bei einer Änderung; beim Anlegen gibt es nur das `after`-Ereignis) | `typeId` |
| `type.access-changed` | after | eine Änderung der Zugriffslisten einer Sitzungsart (nicht, wenn dieselben Gruppen erneut gespeichert werden) | `typeId`. `ctx.types.readers(typeId)` antwortet mit den neuen Lesenden |
| `attachment.upload` | before, after | das Hochladen eines Anhangs | `protocolId`, `typeId`, `name`; eine `before`-Änderung darf die Datei umbenennen. Das `after`-Ereignis ergänzt `attachmentId` |
| `attachment.delete` | after | das Entfernen eines Anhangs | `protocolId`, `attachmentId` |
| `mention.resolve` | collect | eine Erwähnung wie `@anna`, die die App verstehen muss | `name`, `protocolId`, `typeId`, `field?` (das Feld, in dem sie steht, etwa `assignees`); antworte mit einem Anspruch `{ tier, kind, id, label, pluginId }` oder nichts. Der beste `tier` gewinnt: `field`, `protocol`, `registry`, `directory` |
| `mention.suggest` | collect | die Eingabe von `@` in den Editoren | `query`, `protocolId`, `typeId`, `field?`; antworte mit einer Liste solcher Ansprüche |
| `webhook.dispatch` | before | jede Zustellung an einen Webhook; `HookAbort` verwirft sie, und ihr Protokoll sagt das | `event`, `webhookId` |
| `settings.changed` | after | eine Änderung der Einstellungen eines Plugins in einem Geltungsbereich, in der Transaktion, die sie speichert; das Ereignis heißt `core:settings.changed` | `pluginId`, `scope` (`global`, `user` oder `meetingType`), `scopeId?`, `changed` (die Namen der Schlüssel, nie ihre Werte). Ein Plugin bekommt es für seine eigenen Einstellungen und die der Plugins, die es als Abhängigkeit erklärt |
| `protocol.badges` | collect | die Protokollseite (für die angemeldete Person) und die öffentliche Seite (für den anonymen Akteur, weil sie für alle gleich ist), bei jedem Aufruf | `protocolId`, `typeId`, `actor`; antworte mit einer Liste von `{ label, tone, protocolId? }`: `label` trägt die ganze Bedeutung in der Sprache der lesenden Person, `tone` (`neutral`, `success`, `warning`) unterstützt sie nur. Der Kern zeigt die Abzeichen auf dem Server unter dem Titel. Zu `protocolId` setzt der Kern einen Link mit der öffentlichen Bezeichnung dieses Protokolls, nur wenn die lesende Person es dort lesen darf. Ein Abzeichen ist öffentliche Metadaten, nie interner Text; halte den Handler schnell |
| `auth.login` | before, after | eine Anmeldung: `before` vor der Sitzung (`HookAbort` lehnt sie ab, und die Anmeldeseite zeigt deine Meldung), `after`, sobald es sie gibt | `userId` |
| `user.created` | after | die erste Anmeldung eines Kontos | `userId`, `username?`, `name`, `email`, `locale` |
| `user.updated` | after | eine Anmeldung mit geänderten Angaben | `userId`, `changed` (`name`, `email`, `locale` oder `username`) |
| `user.deleted` | after | das Löschen eines Kontos. Lösche, was du darüber speicherst | `userId` |
| `group.changed` | after | eine Änderung der SSO-Gruppen eines Kontos | `userId`, `groups`, `added`, `removed` |
| `plugin.enable` | before, after | das Aktivieren eines Plugins; `HookAbort` lehnt es ab | `pluginId` |
| `plugin.disable` | before, after | das Deaktivieren eines Plugins. Nach einer Ablehnung sieht die Administration deine Meldung und kann das Plugin trotzdem deaktivieren. Zu sich selbst wird ein Plugin nicht gefragt | `pluginId` |
| `time.timezone` | resolve | `getTimezone()` | `protocolId?`, `typeId?`, `userId?`; gib eine IANA-Zeitzone zurück oder nichts, um die Frage dem nächsten Handler und der Zeitzone der Instanz zu überlassen |
| `seo.head` | wrap | den Kopf einer öffentlichen Seite sowie der Start- und der Anmeldeseite der App | `page` (`protocol`, `plugin-page` oder `app-page`), `locale`; rufe `next()` auf und gib dessen Kopf mit deinen Änderungen zurück, etwa mit `links` zu einem Feed (`rel: "alternate"`, ein Medientyp, eine absolute Adresse und ein Titel). Der Kern prüft das Ergebnis und nimmt seinen eigenen Kopf, wenn es ungültig ist. Ob eine Seite indexiert wird, gehört nicht dazu |
| `seo.indexing` | resolve | die Entscheidung, ob Suchmaschinen eine öffentliche Seite aufnehmen dürfen | `page`, `core` (die Entscheidung der Einstellungen); gib `index` oder `noindex` zurück, oder nichts, um sie zu lassen |
| `seo.robots-txt` | wrap | `robots.txt` | `groups` (`userAgents`, `allow`, `disallow`), `sitemaps`; rufe `next()` auf und gib dessen Antwort mit deinen Änderungen zurück. Was die App erlaubt und die Sitemap bleiben |
| `seo.indexing-changed` | after | eine Änderung der Einstellungen für Suchmaschinen: eines Protokolls, einer Sitzungsart oder der Website | `scope` (`protocol`, `type` oder `settings`), `id?` |

**Ein Fehler sperrt niemanden aus.** Bei `auth.login` und `plugin.disable` lehnt nur ein `HookAbort` ab. Ein `before`-Handler, der dort anders scheitert oder zu lange braucht, wird protokolliert und übersprungen.

**Ereignisse anderer Plugins.** Ein Plugin beobachtet das Ereignis eines anderen mit `ctx.hooks.after("<ns>:<name>/<event>", handler)`, über dieselbe Zustellung. Es darf seine eigenen Ereignisse beobachten und die der Plugins, die es als Abhängigkeit erklärt (vorgeschrieben, optional oder empfohlen); jedes andere wird beim Start abgelehnt. Wer das Ereignis auslöst, typisiert seine Nutzdaten, indem er `PluginEvents` erweitert. Ein Ereignis kommt meist wenige Sekunden nach der Transaktion an, die es ausgelöst hat; ist die Verbindung der Instanzen untereinander gestört, dauert es bis zu einer Minute.

## Mit wessen Rechten dein Code läuft

Dein Code handelt immer für jemanden, und `ctx.protocols`, `ctx.types`, `ctx.access`, `ctx.permissions` und die Exporte anderer Plugins geben ihm, was diese Person darf. Du übergibst dabei niemanden. `ctx.actor()` sagt, wer es ist.

| Code | Handelt für |
| --- | --- |
| Aktionen, Routen, Seitendaten, Antworten zur Verfügbarkeit | den Aufrufer: ein Benutzer, ein API-Schlüssel oder ein Besucher |
| `disclose` eines Datenbestands | den Benutzer, der exportiert |
| Die Ladefunktion von `ctx.cache.cached` | einen Besucher, weil alle den Wert teilen |
| Hooks, Ereignisse, Jobs, die übrigen Funktionen eines Datenbestands, `setup` | das System, das alles darf |

Wer etwas nicht lesen darf, bekommt eine Antwort, als gäbe es das nicht. Eine Änderung ohne die nötigen Rechte wirft `AccessDenied`; der Host antwortet darauf mit 403.

Ändere das bewusst, und nur für den Schritt, der es braucht:

- **`ctx.asSystem(fn)`** führt `fn` mit den Rechten des Systems aus. Prüfe vorher, was der Aufrufer verlangen darf, und gib nicht mehr zurück, als er sehen darf. Suche nach `asSystem(`, wenn du ein Plugin prüfst.
- **`ctx.asUser(id, fn)`** lässt einen Job oder Webhook für einen Benutzer handeln, mit dessen aktuellen Gruppen. Das geht nur auf Systemebene.
- **`ctx.asAnonymous(fn)`** führt `fn` als Besucher aus, für einen Text, den alle bekommen.

```ts
ctx.jobs.define("digest", async ({ userId }) => {
	const types = await ctx.asUser(userId, () => ctx.types.readable());
	// …
});
```

Ein Hook läuft auf Systemebene, auch wenn ihn ein Benutzer ausgelöst hat. Nennen seine Daten einen `actor` und ist die Antwort für diesen bestimmt, nimm `forActor(ctx, actor)(fn)` aus dem SDK.

**Deine eigenen Exporte** laufen für den, für den der Code des aufrufenden Plugins handelt. Prüfe also mit denselben Diensten: Antworte mit `undefined` oder einer leeren Liste, wenn der Aufrufer etwas nicht lesen darf. Ein Export, den nur sein Aufrufer beurteilen kann, etwa das Senden einer E-Mail, beginnt mit `requireSystem(ctx, "Sending a mail")`; das andere Plugin prüft dann seinen Benutzer und ruft ihn in `asSystem` auf.

## Eine frische Anmeldung verlangen

Manche Schritte brauchen einen Nachweis, wer am Computer sitzt, etwa eine Unterschrift. Angemeldet zu sein genügt dafür nicht: Jemand kann den Browser offen gelassen haben. Verlange dann, dass sich die Person beim Identitätsanbieter erneut anmeldet:

1. Prüfe in deiner Aktion `await ctx.auth.confirmedUntil()`. Es ist `undefined`, solange die Person nicht bestätigt hat, dass sie es ist. Antworte mit einem eigenen Code, damit deine Seite es sagen kann.
2. Verlinke auf deiner Seite `confirmPath(path)` aus `@tingbok/plugin-sdk/auth`. `path` ist die Seite, zu der es zurückgeht.
3. Die Person meldet sich erneut an und kommt zurück. 5 Minuten lang sagt `confirmedUntil`, bis wann das gilt.

```ts
import { confirmPath } from "@tingbok/plugin-sdk/auth";

handler: async ({ id }, { db }) => {
	if ((await ctx.auth.confirmedUntil()) === undefined) return { problem: "confirm" };
	await sign(db, id);
	return {};
},
```

Die Bestätigung gehört zu einem Browser. Jobs, Hooks, API-Schlüssel und Code in `ctx.asSystem` haben nie eine; prüfe sie also, bevor du über die Rechte der Person hinausgehst. Sagt der Identitätsanbieter nicht, wann die Anmeldung erfolgte, kann niemand bestätigen, und die Seite nennt den Grund. In Tests steht `host.confirmIdentity(userId)` für die erneute Anmeldung.

## Protokolle ändern

Jede Änderung läuft für den, für den dein Code handelt (siehe [Mit wessen Rechten dein Code läuft](#mit-wessen-rechten-dein-code-läuft)). Ein Benutzer braucht die Berechtigung aus der Tabelle, und ein offener Editor zeigt die Änderung sofort. Das Audit-Protokoll nennt bei jeder Änderung dein Plugin.

| Aufruf | Wirkung | Ein Benutzer braucht | Auf Systemebene |
| --- | --- | --- | --- |
| `edit({ protocolId, change })` | ändert den Text: Kopfdaten, Tagesordnungspunkte, Blöcke oder alles | `core:protocol.edit` und `core:protocol.read-internal` | `"edit"` |
| `editFrontMatter`, `editBlocks`, `appendToItem` | ändern einen Schlüssel oder die Blöcke eines Typs oder ergänzen einen Tagesordnungspunkt | `core:protocol.edit` | `"edit"` |
| `issueIds({ protocolId, namespace, count })` | gibt neue IDs wie `M-12` für Einträge, die du gleich schreibst | `core:protocol.edit` | `"edit"` |
| `create({ typeId, date, … })` | legt ein geplantes Protokoll an, aus der Tagesordnung der Sitzungsart oder aus deinem `markdown` | `core:protocol.create` | `"create"` |
| `deletePlanned(protocolId)` | löscht ein Protokoll, das noch geplant ist | `core:protocol.delete` | `"create"` |
| `changeStatus({ protocolId, to })` | startet, öffnet wieder (`"in-progress"`) oder kompiliert (`"draft"`) | `core:protocol.edit` | `"lifecycle"` |
| `publish({ protocolId })`, `unpublish(protocolId)` | veröffentlichen einen Entwurf oder machen ihn wieder zum Entwurf | `core:protocol.publish`, `core:protocol.unpublish` | `"lifecycle"` |
| `ctx.attachments.add(…)`, `remove(…)` | fügen [Anhänge](#dateien) hinzu und entfernen sie | `core:attachment.upload` | `"attachments"` |

**Gib an, was dein Plugin von sich aus tut.** Ein Hook, ein Job, ein Ereignis oder ein Schritt in `asSystem` braucht den Eintrag der letzten Spalte im Manifest, zum Beispiel `protocolAccess: ["edit", "lifecycle"]`. Admins sehen ihn auf der Plugin-Seite, bevor sie das Plugin aktivieren, und ohne ihn wirft der Aufruf einen `ProtocolAccessError`. Was du für einen Benutzer tust, braucht keine Angabe.

**Der Entwurf.** `change` bekommt einen `ProtocolDraft` mit dem aktuellen Text und ändert ihn direkt:

```ts
await ctx.protocols.edit({
	protocolId,
	change: (draft) => {
		draft.setFrontMatter("location", "Rathaus");
		draft.addItem({ title: "Haushalt", content: "Siehe Anhang." });
		for (const block of draft.blocks("motion")) {
			draft.updateBlock(block.position, {
				data: { ...block.data, status: "open" },
			});
		}
	},
});
```

- `change` läuft innerhalb des Schreibvorgangs. Halte es kurz, synchron und ohne Nebenwirkungen, und lade vorher, was es braucht. Wirft es einen Fehler, wird nichts geschrieben.
- Geschrieben werden nur die Zeilen, die du geändert hast. Die Urheberschaft der übrigen und die Cursor offener Editoren bleiben.
- Der Entwurf zeigt interne Teile, auch wenn der Aufrufer nicht danach gefragt hat. Gib nichts daraus zurück.
- Tagesordnungspunkte benennt ihr `anchor`, Blöcke ihre `position`. Lies `agenda` oder `blocks()` neu, nachdem du etwas hinzugefügt, verschoben oder entfernt hast.
- `draft.replaceBlock(position, markdown)` setzt Text an die Stelle eines Blocks, und ein leerer Text entfernt ihn.
- `draft.ids` listet die IDs im Text: die von Blöcken und Aufgabenzeilen (`M-12`, `T-4`) und die in Verweisen (`[[M-12]]`). `draft.renameIds({ "M-12": "M-40" })` ändert einen Eintrag und jeden Verweis darauf in diesem Text, und `null` entfernt eine ID.
- Ein Aufruf, der mehr an der Tagesordnung ändern würde, als er nennt, etwa ein Inhalt mit einer Überschrift oder einem offenen Codeblock, wirft einen `ProtocolDraftError`. `setText` ersetzt alles und überlässt das dir.

**Ein Text von anderswo**, etwa aus einem Import, hat IDs, die auf dieser Instanz andere Einträge benennen. Lege zuerst das Protokoll an, hole dir mit `issueIds` neue für den Namensraum (`M` bei `M-12`) und schreibe den Text im selben `edit` mit `renameIds`.

**Was für alle gilt**, auch für das System: Ein Protokoll, das gerade veröffentlicht wird oder veröffentlicht ist, lässt sich nicht bearbeiten (nimm die Veröffentlichung erst zurück), das Veröffentlichen durchläuft dieselben Prüfungen und Hooks wie die Schaltfläche, und ein Block darf nicht dort stehen, wo die Verschachtelungsregeln ihn verbieten. Eine gesperrte Tagesordnung hält Benutzer ohne `core:protocol.agenda.override` auf, das System nicht.

**Nur einmal anlegen.** Gib `create` einen `originKey`, wenn ein Hook, ein Job oder ein Import zweimal laufen kann. Der zweite Aufruf gibt das erste Protokoll mit `created: false` zurück. Alle Plugins teilen sich diese Schlüssel, also beginne deine mit der ID deines Plugins.

**Veröffentlichen dauert Sekunden**, weil dabei die PDFs entstehen. Mach es in einem Job, nie in einem Hook, der in einer Transaktion läuft.

## Regeln von Sitzungsarten

Wer eine Sitzungsart verwaltet, richtet [Regeln](meeting-types.md#regeln) ein: worauf eine Regel wartet, einen Abstand und was sie dann tut. Ein Plugin kann beide Listen ergänzen. Das Manifest erklärt jeden Eintrag mit einer Bezeichnung und dem Valibot-Schema dessen, was eine Regel dazu wählen darf; der Regeleditor baut die Felder aus dem Schema.

```ts
// manifest.ts
export const QUORUM_REACHED = "acme:quorum/reached";

ruleTriggers: [
	{
		id: QUORUM_REACHED,
		label: m.trigger_reached,
		config: v.object({
			least: v.pipe(v.optional(v.number(), 10), v.title("trigger_least")),
		}),
	},
],
ruleActions: [
	{
		id: "acme:quorum/announce",
		label: m.action_announce,
		config: v.object({}),
		preview: "previewAnnouncement",
	},
],
```

**Auslöser.** Melde jeden Anlass mit `ctx.rules.fire`. Das startet die aktiven Regeln der Sitzungsart des Protokolls, die auf den Auslöser warten, jede nach ihrem eigenen Abstand.

```ts
ctx.hooks.after("acme:quorum/counted", ({ protocolId, count }) =>
	ctx.rules.fire({
		trigger: QUORUM_REACHED,
		protocolId,
		key: "reached",
		matches: ({ least }) => count >= (least as number),
	}),
);
```

- `key` benennt den Anlass innerhalb des Protokolls. Eine Regel startet einmal je Schlüssel, eine wiederholte Meldung bewirkt also nichts. Nimm die ID dessen, was passiert ist, oder ein festes Wort für etwas, das nur einmal passiert.
- `matches` bekommt die Einstellungen jeder wartenden Regel, mit den Vorgaben des Schemas, und entscheidet, ob der Anlass einer für sie ist. Ohne `matches` startet jede wartende Regel.
- Eine Regel tut, was die Verwaltenden der Sitzungsart gewählt haben. Sie läuft deshalb unabhängig davon, welche Rechte die Person hat, für die dein Code gerade läuft. Melde nur, was wirklich passiert ist.
- `fire` hat eine eigene Transaktion. Rufe es im Handler eines Ereignisses auf, das du mit deiner Änderung auslöst, wie oben: Der Handler läuft nur, wenn die Änderung gespeichert ist, und noch einmal, wenn der Aufruf scheitert.
- Eine Regel, die später hinzukommt oder eingeschaltet wird, startet nicht für frühere Anlässe.

**Aktionen.** Der Host übergibt einen Lauf über den Hook `rule.action` an dein Plugin, mindestens einmal. Prüfe `actionId`, denn der Hook bringt die Aktionen aller Plugins, und nimm `ruleRunId` als Schlüssel für das, was du schreibst.

```ts
ctx.hooks.after("rule.action", async ({ actionId, protocolId, ruleRunId }) => {
	if (actionId !== "acme:quorum/announce") return;
	// …
});
```

**Vorschau und Test.** `preview` und `test` einer Regelaktion nennen Aktionen deines Plugins. Der Regeleditor zeigt für jede genannte eine Schaltfläche, für alle, die die Sitzungsart verwalten. Übernimm `rulePreview` in die Deklaration der Aktion, für ihre Ein- und Ausgabe:

```ts
// actions.ts
previewAnnouncement: rulePreview,

// server.ts
ctx.actions.define("previewAnnouncement", {
	...declared.previewAnnouncement,
	permission: "core:meeting-type.manage",
	meetingType: "typeId",
	handler: async ({ typeId, protocolId, locale, config }) => {
		const protocol = await ctx.protocols.get(protocolId);
		if (protocol?.typeId !== typeId) return { notice: m.not_found() };
		return { title: m.action_announce(), text: await textOf(protocol, locale) };
	},
});
```

- `config` enthält die Einstellungen, die gerade im Editor stehen. Sie sind vielleicht noch nicht gespeichert oder gültig; prüfe sie gegen dein Schema.
- Prüfe wie oben, dass das Protokoll zur Sitzungsart gehört: Die Berechtigung wird nur für die Sitzungsart geprüft.
- Antworte mit `{ title?, text }`, um zu zeigen, was die Aktion schreiben würde, oder mit `{ notice }`, um zu sagen, was passiert ist oder warum es nichts zu zeigen gibt.

Solange dein Plugin ausgeschaltet ist, warten Regeln mit einem seiner Auslöser oder einer seiner Aktionen, und der Editor zeigt sie als inaktiv. In Tests gibt `createTestHost({ rules: [{ id, trigger, config }] })` die Regeln vor, und `host.ruleStarts` nennt, was dein Plugin gestartet hat.

## Protokolle, Zugriff und andere Plugins

- `manifest.syntax` ist ein Syntaxbeitrag oder eine Liste davon, für ein Plugin mit mehreren Blocktypen. `syntaxContributions(manifest)` liest beides.
- `ctx.access.canRead(protocolId)`, `canReadInternal` und `canEdit` sagen, was der darf, für den der Code handelt. `ctx.protocols` lässt schon weg, was er nicht lesen darf; frage, bevor du etwas zurückgibst, das dein Plugin aus einem Protokoll gespeichert hat. `canEdit` steht für `core:protocol.edit`, auch solange der Text eingefroren ist, für eine Route oder einen Handler, der Bearbeitende anders behandelt. Eine Aktion, die nur Bearbeitende aufrufen dürfen, nennt stattdessen die Berechtigung.
- `ctx.protocols.readAgenda(protocolId)` listet die Tagesordnungspunkte mit ihren öffentlich unbedenklichen Titeln, und `ctx.protocols.appendToItem({ protocolId, anchor, markdown })` fügt an einen davon Markdown als strukturierte Änderung an.
- `ctx.time.getTimezone({ protocolId, typeId, userId })` gibt die Zeitzone eines Protokolls, einer Sitzungsart oder eines Benutzers zurück. Jede ID ist optional; gib alle an, die du kennst, denn der Hook `time.timezone` eines anderen Plugins entscheidet danach. Antwortet kein Hook, ist es die Zeitzone der Instanz.
- `ctx.languages()` nennt die Sprachen der Instanz, auch die aus Sprach-Plugins.
- **Texte außerhalb einer Anfrage brauchen eine Sprache.** In einer Aktion, einer Route oder einer Seite erscheint eine Nachricht in der Sprache dessen, der gefragt hat. Ein Job, ein Event-Handler oder ein Hook hat vielleicht niemanden, den er fragen kann, und `m.done()` wirft dort einen Fehler. Gib die Sprache deshalb an: `m.done({}, { locale })`. Nimm sie aus dem, was du über den Leser weißt, oder biete eine Einstellung an, wenn der Text an eine Gruppe geht, etwa als Nachricht in einen Chat.
- `ProtocolSummary.draftedAt` ist der Zeitpunkt, zu dem ein Protokoll erstmals ein Entwurf wurde.
- `ctx.protocols.find({ publicOnly: true, order: "published", limit })` listet die Protokolle mit öffentlicher Seite nach ihrer letzten Veröffentlichung, das neueste zuerst. Rufe es für eine öffentliche Liste in `ctx.asAnonymous` auf: Dann fehlt, was ein `permission.check`-Hook Besuchern verweigert.
- `ctx.seo.indexing(page)` ist die Entscheidung, ob Suchmaschinen eine Seite aufnehmen dürfen, nach allen Einstellungen und Hooks. Lass in einer öffentlichen Liste weg, was nicht aufgenommen werden darf. `ctx.seo.site()` gibt den Namen der Website.
- Mit `builtin:attendance` erfasst du, wer da war (`setPresent`, `setTimes`, `addGuest`), und erfährst, wenn sich die Liste oder die Beschlussfähigkeit geändert hat (`ctx.hooks.after("builtin:attendance/attendance.changed", …)` und `builtin:attendance/quorum.changed`). `ctx.hooks.resolve("builtin:attendance/voter.eligible", …)` gibt oder entzieht das Stimmrecht mit einer Begründung, für eine Sitzung oder, wenn die Frage eine `motionId` enthält, nur für diesen Antrag; alle Zahlen richten sich nach der Antwort. Die Beschlussfähigkeit wird neu geprüft, wenn sich die Anwesenheit ändert, nicht wenn sich deine Antwort ändert. `electorateNow` sagt, wer abstimmt und wie viele Mitglieder es gibt, für mehrere Abstimmungen auf einmal. `expectedPeople` nennt die Mitglieder, die eine Sitzungsart erwartet, und `expected.changed` meldet, dass es andere sein können. Der Slot `builtin:attendance/attendance.panel` ergänzt den Bereich.
- Mit `builtin:motions` liest du Anträge (`get`, `list`) und entscheidest einen mit `setStatus` im Text eines Protokolls, mit Begründung. `createOutside` legt einen Antrag an, der ohne Sitzung entschieden wurde; er bleibt intern, bis das Protokoll veröffentlicht ist, das du mit `recordOutside` nennst. `categories` listet die Abstimmungsarten, und `judgeVote` wendet die Regel einer davon auf eine Abstimmung an, die dein Plugin durchgeführt hat. Über zwei Hook-Punkte wirkst du an Entscheidungen mit: `ctx.hooks.resolve("builtin:motions/motion.outcome", …)` bewertet eine Abstimmung nach einer eigenen Regel statt nach ihrer Abstimmungsart, und `ctx.hooks.collect("builtin:motions/motion.before-decide", …)` lehnt eine Entscheidung mit einer Begründung ab; das blockiert auch die Veröffentlichung eines von Hand eingetippten Status. `MotionCard` und `VoteBar` (`usePlugin("builtin:motions")`) zeigen Anträge auf deinen eigenen Seiten und lassen sich ersetzen, die Slots `builtin:motions/motion.card` und `builtin:motions/motion.page` ergänzen die der App.
- Mit `builtin:todos` liest du Aufgaben (`get`, `list`) und das, was nur die öffentlichen Teile über eine sagen (`publicText`, für einen Text, der die App verlässt), legst mit `create` eine in einem noch bearbeitbaren Protokoll an und änderst eine mit `change` (`setStatus`, `assign`) außerhalb ihrer Protokolle. `builtin:todos/todo.before-change` und `builtin:todos/reminder.before-send` können mit einer Begründung ablehnen. `TodoRow` und `TodoList` (`usePlugin("builtin:todos")`) zeigen Aufgaben auf deinen eigenen Seiten, die Slots `builtin:todos/todo.actions` und `builtin:todos/todo.page` ergänzen die der App.
- Mit `builtin:people` liest und änderst du Personen, Gruppen und Mitgliedschaften, mit den Rechten dessen, für den dein Code handelt: Lesen braucht `builtin:people.read`, Ändern `builtin:people.manage`. Handler von `builtin:people/person.before-archive`, `person.before-merge` und `person.before-forget` geben einen Grund zurück, um zu widersprechen; ein Admin kann mit eigener Begründung fortfahren, eine Aufbewahrungsregel behält die Person. Die Slots `builtin:people/person.card` (auch für Lesende sichtbar) und `builtin:people/people-group.card` ergänzen die Karten, `person.resolve-extra` ergänzt Abzeichen. `registerField` fügt ein Feld hinzu, siehe unten.
- `builtin:people` zeigt außerdem, ob eine Person oder Gruppe Erinnerungen möchte (`reminders`).
- `builtin:mail` versendet mit `sendMail` E-Mails, wenn der Versand laut `isConfigured()` eingerichtet ist. Ein Handler von `builtin:mail/mail.before-queue` sieht jede neue Mail mit dem Plugin, das sie sendet, und ändert Empfänger, Kopien, Antwortadresse, Text und Dateien oder lehnt sie ab. `registerTransport` ergänzt einen Versandweg und `registerRecipientType` eine Art von Empfängern, siehe unten.
- `builtin:printer` druckt ein Protokoll oder einen Block (`printDocument`) oder ein beliebiges PDF von dir (`printPdf`), für denjenigen, für den dein Code handelt, oder als System für niemanden; `jobStatus` sagt, wie es um den Auftrag steht. Ein Handler von `builtin:printer/job.before-queue` sieht jeden neuen Auftrag mit dem Plugin, das druckt, und ändert Namen, Optionen und Dokument oder lehnt ihn ab. Die Ereignisse `builtin:printer/job.completed` und `job.failed` melden sein Ende. `registerTransport` ergänzt einen Weg zu Druckern, siehe unten.
- `builtin:meetings` listet die kommenden Sitzungen (`upcoming`) und sagt, ob ein Protokoll genehmigt ist (`approvalOf`), für denjenigen, für den dein Code handelt. `repliesOf` nennt, was die eingeladenen Mitglieder geantwortet haben. Die Ereignisse `builtin:meetings/meeting.planned`, `meeting.moved` (mit dem Datum und Ort davor) und `meeting.cancelled` melden jedes geplante Protokoll, ob ein Sitzungsblock, eine Wiederholung oder eine Person es geplant hat. Ein Handler von `builtin:meetings/protocol.before-approve` lehnt eine Genehmigung mit einer Begründung ab, ob ein Bearbeitender, ein anderes Plugin oder ein angenommener Antrag sie gibt. `ctx.hooks.resolve("builtin:meetings/meeting.url", …)` liefert die URL einer Online-Sitzung. Die Slots `builtin:meetings/meeting.card` und `builtin:meetings/approval.panel` ergänzen jede Sitzung der Karte und der Dashboard-Liste sowie den Bereich zur Genehmigung.
- Mit `builtin:retention` schützt du ein Protokoll durch eine eigene rechtliche Sperre vor dem Löschen (`holdSet`, `holdLift`), und `isHeld` sagt, ob irgendjemand es sperrt. Jedes Plugin hebt nur seine eigene Sperre auf. Ein Handler von `builtin:retention/record.before-purge` wirft `HookAbort` mit einer Begründung, um einen Eintrag zu behalten, den ein Lauf gleich löschen würde; auch ein Handler, der fehlschlägt, behält ihn. Die Ereignisse `builtin:retention/records.purged`, `hold.set` und `hold.lifted` melden, was geschehen ist. Für deine eigenen Daten gibt es Regeln, sobald ihr Datenbestand ein Löschen anbietet.
- `builtin:search` sucht für denjenigen, für den dein Code handelt (`query`), mit den Arten, Sitzungsarten, Daten und Facetten, die du nennst. Die Suchen eines Benutzers zählen zu seinen Suchen pro Minute. Eigenes nimmst du auf Systemebene in den Index auf, in Hooks, Ereignissen und Jobs: `registerSourceKind`, dann `upsertEntry` und `removeEntry`, und ein voller Abgleich (`beginSync`, `endSync`) in `ctx.hooks.after("builtin:search/rebuild", …)`. Einen Eintrag finden diejenigen, die `access` und `audience` nennen; übergib den öffentlichen und den internen Text deshalb als zwei Einträge. `ResultRow` zeichnet ein Ergebnis: `ui.override("builtin:search/ResultRow", …)` zeichnet deine eigene Art und zeigt für alle anderen das Original. `HandleField` ist der Filter für Personen und Gruppen nach ihren Handles. `registerExtractor` liest den Text von Anhängen, siehe unten.
- `builtin:calendar` schreibt die Termine deines Plugins in die Kalender derjenigen, für die sie sind (`upsertEvent`, `removeEvent`), unter einer Art, die du mit `registerSourceKind` meldest, und legt Termine in einem Kalender an (`createEvent`), für denjenigen, für den dein Code handelt. `recurrence` macht aus einem Termin eine Serie; `changeEvent` und `cancelEvent` ändern, was `createEvent` angelegt hat, bei einer Serie auch einen Termin oder einen mit allen folgenden (`listDates` nennt sie). Termine können Erinnerungen (`reminders`) und Teilnehmende (`attendees`) haben: Personen oder Mailadressen, die eine Einladung per Mail bekommen und über deren Links antworten. `attendeesOf` nennt die Antworten, und `builtin:calendar/attendee.replied` meldet jede. Ein Handler von `builtin:calendar/event.before-write` sieht jeden Termin und jede neue Fassung, bevor sie geschrieben wird, und ändert sie oder lehnt sie ab. `registerProvider` ergänzt einen Kalenderdienst, siehe unten.
- Offizielle Plugins, die getrennt installiert werden, beschreiben in ihren eigenen Anleitungen, was sie anderen Plugins anbieten.

### Typen anderer Plugins und deines eigenen

`ctx.plugins.get`, `usePlugin`, `ctx.hooks`, Slots und `usePluginActions` kennen die Typen eines Plugins, sobald seine Deklarationen zu deiner Typprüfung gehören. Importiere sie nur für ihre Typen:

```ts
import type {} from "@tingbok/plugin-sdk/builtin/todos";

const todos = ctx.plugins.get("builtin:todos"); // typisiert, oder undefined, solange das Plugin aus ist
```

- **Eingebaute Plugins:** Das SDK hat für jedes einen Einstieg, `@tingbok/plugin-sdk/builtin/<name>`, mit allem, was dessen `types.ts` deklariert. Sie passen zu dem Release, aus dem das SDK stammt.
- **Plugins, die getrennt installiert werden,** bringen keine Typen mit; `ctx.plugins.get` antwortet dann mit `unknown`. Schreibe den Teil, den du nutzt, nach der Anleitung des Plugins als eigenes Interface auf und nenne es dort, wo du die Exporte holst: `ctx.plugins.get("acme:budget") as Budget | undefined`.
- **Dein eigenes Plugin:** Deklariere deine Aktionen, damit `usePluginActions` sie kennt, und was andere von dir nutzen (`PluginExports`, `PluginClientExports`, `PluginEvents`, `PluginHookPoints`, `PluginSlots`, `PluginComponents`, `PluginLiveTopics`):

```ts
// types.ts, von client.ts mit `import type {} from "./types.ts";` importiert
import type { declared } from "./actions.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"acme:budget": typeof declared;
	}
}
```

### Etwas bei einem anderen Plugin registrieren

Manche Exporte nehmen etwas von dir entgegen, zum Beispiel ein Feld, einen Versandweg oder einen Textleser. Registriere es mit `ctx.plugins.extend(id, register)` in deinem Setup. `register` bekommt die Exporte des Plugins einmal auf jeder Instanz, auch solange es ausgeschaltet ist. So ist alles bereit, wenn ein Admin es einschaltet. Ist das Plugin nicht installiert oder liegt seine Version außerhalb des Bereichs, den du angibst, passiert nichts.

Tu in `register` nichts anderes, denn das Plugin kann ausgeschaltet sein. Alles, was du zu anderen Zeiten aufrufst, in Handlern und Jobs, kommt aus `ctx.plugins.get`.

### Ein Feld für Personen

Dein Plugin kann Personen um ein Feld ergänzen, zum Beispiel um eine Telefonnummer. Die Seite Personen zeigt und ändert es, und es gehört zu den CSV-Dateien, zum Datenbestand `people` und zum Export der Daten einer Person. Registriere es in deinem Setup:

```ts
ctx.plugins.extend("builtin:people", (people) =>
	people.registerField({
		id: "phone",
		label: m.phone,
		type: "text",
		visible: "readers",
		read: (personIds) => phonesOf(personIds),
		check: ({ value }) =>
			isPhone(value) ? undefined : { reason: m.not_a_phone },
		write: ({ personId, value }) => savePhone(personId, value),
	}),
);
```

- Die Werte speicherst du in deinen eigenen Tabellen. Die Typen sind `text`, `multiline`, `date` und `choice` (mit `options`); Länge, Datum und Auswahl werden geprüft, bevor du gefragt wirst.
- Wer die Personen verwaltet, sieht und ändert das Feld. `visible: "readers"` zeigt es allen, die das Verzeichnis lesen dürfen.
- Lehne einen Wert in `check` ab, nicht in `write`. Ein Fehler in `write` macht die Änderung an der Person rückgängig, aber nicht, was andere Plugins dafür schon geschrieben haben: Jedes Plugin hat eine eigene Datenbankverbindung.
- `write` bekommt `null`, um einen Wert zu entfernen, auch wenn eine Person zusammengeführt oder vergessen wird. Das wird nach einem Fehler wiederholt; dasselbe zweimal zu schreiben darf also nicht schaden.
- `fieldsOf` gibt dir die Felder aller Plugins für einige Personen, soweit derjenige sie sehen darf, für den dein Code handelt.

### Ein Versandweg für E-Mails und Arten von Empfängern

Registriere beides in deinem Setup:

```ts
ctx.plugins.extend("builtin:mail", (mail) => {
	mail.registerTransport({
		id: "api",
		label: m.transport,
		isConfigured: async () => (await apiKey()) !== undefined,
		send: ({ deliveryId, to, cc, replyTo, subject, text, html, attachments }) =>
			postToService(/* … */),
	});
	mail.registerRecipientType({
		id: "holder",
		label: m.holders_of_an_office,
		value: m.name_of_the_office,
		resolve: async ({ typeId, value }) =>
			(await holdersOf(typeId, value)).map((personId) => ({ personId })),
	});
});
```

- Ein Admin wählt einen Versandweg für die ganze Instanz. Solange er gewählt ist, geht nichts über SMTP hinaus, auch wenn dein Plugin ausgeschaltet ist.
- `send` ist fertig, sobald der Dienst die Mail übernommen hat. Bei einem Fehler wird die Mail erneut versucht, insgesamt fünfmal, und das Versandprotokoll zeigt die Fehlermeldung; lass Geheimnisse darin weg. `deliveryId` bleibt bei jedem Versuch gleich: Gib sie weiter, wenn der Dienst wiederholte Anfragen erkennt.
- Dein Plugin hat seine eigenen Einstellungen, auch die Absenderadresse, und deklariert die Hosts, die es anspricht.
- Eine Art von Empfängern erscheint in den Einstellungen einer Sitzungsart und in den Regeln für E-Mails. `value` ist die Bezeichnung eines Textes, nach dem dort gefragt wird; lass es weg, wenn du keinen brauchst. Antworte mit Personen (`personId`) oder Adressen.
- `resolve` läuft, wenn die Mails geschrieben werden. Bei einem Fehler bekommen die anderen Empfänger ihre Mail, und deine werden erneut versucht.

### Ein Weg zu Druckern

Drucker werden über IPP angesprochen. Für jeden anderen Weg, etwa einen Druckdienst im Web, registriere eine Verbindung in deinem Setup:

```ts
ctx.plugins.extend("builtin:printer", (printer) =>
	printer.registerTransport({
		id: "api",
		label: m.print_service,
		address: m.printer_number,
		send: async ({ jobId, address, jobName, options, document }) => {
			const job = await postToService(/* … */);
			return { state: "printing", handle: job.id };
		},
		status: async ({ handle }) => progressOf(await askService(handle)),
		test: async (address) => (await printerAt(address))?.state,
	}),
);
```

- Ein Admin wählt die Verbindung für jeden Drucker. `address` ist die Bezeichnung eines Textes, nach dem die Einstellungen dabei fragen; lass es weg, wenn du keinen brauchst.
- `send` sagt, was aus dem Auftrag wurde: `printing` mit einem `handle`, der ihn benennt, ein Endzustand (`completed`, `aborted`, `canceled`), `refused` mit einem Grund oder `unreachable` mit einem Grund, wenn nichts an den Drucker ging. Nur bei `unreachable` wird es erneut versucht, insgesamt sechsmal.
- Wirft `send` einen Fehler, weiß niemand, ob gedruckt wurde. Der Auftrag endet als unbekannt und wird nie von selbst noch einmal gesendet. Fange deshalb ab, was vor dem Senden schiefging, und antworte `unreachable`.
- `status` wird alle 30 Sekunden gefragt, höchstens einen Tag lang. Ein Dienst, den man nicht fragen kann, antwortet schon in `send` mit `completed`, sobald er den Auftrag übernommen hat.
- Die Gründe stehen in der Auftragsliste; lass Geheimnisse darin weg.
- Solange dein Plugin ausgeschaltet ist, werden seine Drucker nicht angeboten, und wartende Aufträge werden erneut versucht und schlagen dann fehl. Sie gehen nie an einen anderen Drucker.

### Ein Kalenderdienst

`builtin:calendar` spricht CalDAV. Für einen Dienst mit einer eigenen Schnittstelle meldest du im Setup einen Anbieter an. Man wählt ihn dann beim Hinzufügen eines Kontos, und seine Kalender funktionieren wie alle anderen:

```ts
ctx.plugins.extend("builtin:calendar", (calendar) =>
	calendar.registerProvider({
		id: "cloud",
		label: m.cloud_calendar,
		signIn: {
			start: async ({ state, redirectUrl }) => ({
				url: authorizeUrl({ state, redirectUrl }),
			}),
			finish: async ({ query, redirectUrl }) => ({
				secrets: await tokensFor(query.code, redirectUrl),
			}),
		},
		calendars: async (account) => calendarsOf(await api(account)),
		changes: async (account, { calendarId, cursor }) =>
			changesOf(await api(account), calendarId, cursor),
		write: async (account, { calendarId, id, uid, event, timeZone }) =>
			save(await api(account), /* … */),
		remove: async (account, { calendarId, id }) =>
			remove(await api(account), calendarId, id),
	}),
);
```

- `fields` ist, wonach das Formular eines Kontos fragt, etwa eine Adresse oder ein Schlüssel; `type: "secret"` wird verschlüsselt gespeichert und nie angezeigt. `signIn` schickt die Leute stattdessen oder danach auf die Seite des Dienstes. Ein Anbieter kann beides haben.
- `start` antwortet mit der `https`-Adresse dieser Seite, die `state` enthält. Der Dienst schickt die Leute zu `redirectUrl` zurück. Das ist für jeden Anbieter `<Adresse der App>/api/v1/plugins/builtin/calendar/sign-in`: Wer die Instanz betreibt, trägt sie beim Dienst ein. Was `finish` antwortet, wird mit dem Konto gespeichert.
- Jeder Aufruf erhält das Konto (`account`) mit seinen `values` und `secrets`. Ist ein Token abgelaufen, rufe `account.renew(async (secrets) => …)` auf: Es speichert die neuen, und nur eine Instanz zugleich fragt den Dienst.
- `changes` antwortet, was sich seit `cursor` geändert hat, oder ohne ihn alles. Nenne in `all` alle Termine, wenn die Antwort den ganzen Kalender betrifft: Welche die App kennt und du nicht nennst, sind weg. `known` enthält die Versionen, die die App hat, für einen Dienst, der keine Änderungen melden kann.
- Ein Termin hat die Form, die dir lieber ist: als Felder (`event`, `timeZone`, `uid`) oder als iCalendar-Text (`ics`). `write` erhält beides.
- `event.attendees` nennt, wer eingeladen ist. Die Einladungen hat die App verschickt; sage einem Dienst, der eigene verschicken würde, dass er es lassen soll.
- `write` kann sich wiederholen, wenn eine Antwort verloren ging. Suche einen Termin deshalb über seine `uid`, bevor du einen zweiten anlegst. Die Fassung der App gewinnt; melde `overwritten`, wenn jemand den Termin beim Dienst geändert hatte.
- Wirf ein `ActionAbort` mit einer eigenen Meldung, wenn ein Konto nicht benutzbar ist. Jeder andere Fehler führt zu einem neuen Versuch, und seine Meldung wird womöglich gespeichert; lass Geheimnisse darin weg.
- Solange dein Plugin ausgeschaltet ist, bleiben seine Konten bestehen, und Fälliges wird geschrieben, sobald es wieder eingeschaltet ist.

### Text aus Anhängen

`builtin:search` findet Anhänge nach ihrem Namen. Ein Textleser liest den Text einiger Medientypen, sodass sie auch nach ihrem Inhalt gefunden werden:

```ts
ctx.plugins.extend("builtin:search", (search) =>
	search.registerExtractor({
		id: "pdf",
		mimeTypes: ["application/pdf"],
		extract: async ({ body, signal }) => textOf(await bytesOf(body), signal),
	}),
);
```

- `extract` läuft in einem Job auf Systemebene, einmal für jede Datei und jede Version deines Plugins. Für das Ergebnis gilt der Zugriff der Datei: Wer sie nicht herunterladen darf, findet sie auch nicht nach ihrem Text.
- `mimeTypes` darf eine ganze Gruppe nennen, etwa `image/*`. Ein Textleser, der den Typ selbst nennt, geht vor.
- Die Administratoren begrenzen die Größe der Dateien (25 MB) und die Zeit für jede Datei (60 Sekunden). `signal` endet, wenn die Zeit um ist. Der Job teilt sich seine Instanz mit allem anderen; überlass schwere Arbeit einem Dienst oder einem Worker-Thread.
- Eine Datei, die sich nicht lesen lässt, wird nur nach ihrem Namen gefunden. Sie wird mit einer neuen Version deines Plugins erneut versucht, oder wenn ein Administrator den Index neu aufbaut.
- Von einem sehr langen Text zählen die ersten 250.000 Zeichen.

### Andere dein Plugin ergänzen lassen

`createProviders(ctx.plugins)` verwaltet, was andere Plugins über einen deiner Exporte registrieren. `exportsFor` sagt dir, wer aufruft:

```ts
const shapes = createProviders<Shape>(ctx.plugins);
return exportsFor((caller) => ({
	registerShape: (shape: Shape) => shapes.register(caller, shape),
}));
```

`shapes.list()` und `shapes.get(key)` lassen ausgeschaltete Plugins weg. Speichere in deinen Einstellungen den Schlüssel, `<Plugin-ID>/<id>`.

## Zwischenspeichern

`ctx.cache.cached(key, load, { invalidatedBy, ttl })` behält das Ergebnis von `load` im Speicher der Instanz, bis eines seiner Themen verworfen wird, höchstens für `ttl` (ohne Angabe 30 Sekunden). `ctx.cache.invalidate(tx, topic)` verwirft die Werte des Themas auf jeder Instanz, sobald `tx` festgeschrieben ist. Schlüssel und Themen gehören nur deinem Plugin.

```ts
const entries = await ctx.cache.cached("entries", loadEntries, {
	invalidatedBy: "feeds",
});
ctx.hooks.after("protocol.publish", () => ctx.cache.invalidate(ctx.db, "feeds"));
```

Ein `after`-Handler läuft einen Moment nach der Änderung; so lange kann ein gespeicherter Wert veraltet sein. Entscheide damit nie, was jemand lesen darf. `load` läuft mit den Rechten eines Besuchers, egal wer zuerst fragt; nimm darin `ctx.asSystem`, wenn es mehr braucht, und prüfe dann selbst, wer den Wert sehen darf. Ein Schlüssel darf keine ungeprüfte Eingabe aus einer Anfrage enthalten, sonst könnte ein Besucher den Speicher füllen.

## Offene Seiten aktualisieren

Eine Seite kann eine Änderung zeigen, die jemand anderes gemacht hat, ohne neu geladen zu werden. Der Server sagt, dass sich etwas geändert hat, und die Seite fragt über ihre Aktion noch einmal nach. Die Nachricht selbst enthält keine Daten. So entscheidet weiterhin allein die Aktion, was jemand sieht.

Definiere auf dem Server in `setup` ein Thema und melde jede Änderung in ihrer eigenen Transaktion. Die Nachricht geht hinaus, sobald die Transaktion festgeschrieben ist, an die Seiten auf jeder Instanz:

```ts
ctx.live.define("poll", {
	params: v.object({ pollId: v.string() }),
	allow: ({ pollId }) => mayRead(pollId),
});

await ctx.db.transaction(async (tx) => {
	await storeVote(tx, pollId, choice);
	await ctx.live.notify(tx, "poll", { pollId });
});
```

In einer Komponente führt `useLive` eine Funktion aus, wenn sich das Thema ändert:

```svelte
<script lang="ts">
	import { useLive, usePluginActions } from "@tingbok/plugin-sdk/client";

	const { pollId }: { pollId: string } = $props();
	const actions = usePluginActions("acme:polls");
	let poll = $state();
	useLive("acme:polls/poll", () => ({ pollId }), async () => {
		poll = await actions.poll({ pollId });
	});
</script>
```

Gib dem Thema einen Typ für deine Komponenten und die anderer Plugins, die es mit seinem vollen Namen verwenden:

```ts
declare module "@tingbok/plugin-sdk" {
	interface PluginLiveTopics {
		"acme:polls/poll": { pollId: string };
	}
}
```

- **`allow`** läuft mit den Rechten der Person, die zuhört (`ctx.actor()`), wenn sie damit anfängt und noch einmal vor jeder Nachricht. Ein Thema ist nur für Angemeldete, außer es ist mit `public: true` definiert.
- **`params`** sind wenige einfache Werte, zusammen höchstens 1000 Zeichen. Sie kommen aus dem Browser, deshalb prüft sie das Schema. Können sie sich ändern, gib `useLive` eine Funktion; solange sie `undefined` liefert, hört die Komponente nicht zu.
- **Wann die Funktion läuft:** sobald die Seite zuhört, nach jeder Änderung und nach einer verlorenen Verbindung. Kurz aufeinander folgende Änderungen lösen sie einmal aus. Jede Seite wartet vorher bis zu einer Sekunde, damit nicht alle im selben Moment fragen. Eine Seite, die gerade niemand ansieht, wartet, bis sie wieder sichtbar ist.
- **Eine Nachricht kann verloren gehen**, und nicht jeder Proxy reicht WebSockets weiter. Darf eine Seite keine Änderung verpassen, frag zusätzlich ab und zu nach: oft, solange `useLive(…).connected` falsch ist, sonst selten.
- **Der Zeitpunkt einer Nachricht ist sichtbar** für alle, die zuhören. Sende keine für etwas, das geheim bleiben muss, etwa eine einzelne Stimme in einer geheimen Abstimmung.
- Eine Seite hört höchstens 30 Themen zu.

In Tests nennt `host.liveChanges`, was dein Plugin gemeldet hat, und `host.surfaces(id).live` enthält jedes Thema mit einem `allow`, das du für beliebige Lesende fragen kannst.

## HTTP-Routen

`ctx.routes.add({ method, path, … })` antwortet unter `/api/v1/plugins/<namespace>/<name>/<path>`. Ein Abschnitt `:name` ist ein Pfadparameter. Der Handler bekommt die geprüfte Eingabe, die Transaktion und den Aufrufer, dazu `params` (die Parameter des Pfads), `query` (die Query der URL, ungeprüft), `headers` (die Header der Anfrage) und `locale` (die Sprache, in der die App mit dem Aufrufer spricht). Seine Antwort ist ein Wert, der gegen `output` geprüft und als JSON gesendet wird; `undefined` ergibt 204; oder eine selbst gebaute `Response`, die unverändert gesendet wird. Nimm diese letzte Form für eine Datei oder eine bedingte Antwort, etwa `text/calendar` mit `ETag` und `304 Not Modified` beim Kalender-Feed. Ein solcher Handler beantwortet ein unbekanntes Geheimnis im Pfad (das Token eines Feeds) mit `404`, damit die Antwort nicht verrät, ob es das Geheimnis gibt.

**Wer sie aufrufen darf.** `permission` verlangt einen angemeldeten Benutzer mit dieser Berechtigung, `auth: "token"` einen API-Schlüssel, und `auth: "public"` lässt alle zu. Gehört die Berechtigung zu einem einzelnen Protokoll oder einer Sitzungsart, nenne sie mit `resource` aus den Parametern des Pfads. Gibt es sie nicht, wird der Aufruf genauso abgelehnt, als fehle die Berechtigung.

**Was sie annimmt.** `body` legt fest, wie der Inhalt der Anfrage beim Handler ankommt:

| `body` | Eingabe des Handlers |
| --- | --- |
| `"json"` oder nichts | der JSON-Inhalt, mit `input` geprüft; bei GET die Query |
| `"raw"` | die Bytes, wie sie gesendet wurden (`Uint8Array`) |
| `"form"` | ein `FormData` mit den Feldern und Dateien aus `multipart/form-data` oder `application/x-www-form-urlencoded` |

`"raw"` und `"form"` brauchen `maxBytes`. Ist der Inhalt größer, lautet die Antwort `413`, und er wird nicht zu Ende gelesen. Zusätzlich gilt die Grenze des Servers, `BODY_SIZE_LIMIT` (512 KiB, wenn der Betreiber sie nicht anhebt).

**Ein Webhook** prüft seine Signatur an den unveränderten Bytes, bevor er sie auswertet:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

ctx.routes.add({
	method: "POST",
	path: "/hook",
	auth: "public",
	body: "raw",
	maxBytes: 100_000,
	handler: async (bytes, { headers }) => {
		const expected = createHmac("sha256", secret).update(bytes).digest();
		const given = Buffer.from(headers.get("x-signature") ?? "", "hex");
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
			return new Response(null, { status: 401 });
		}
		await ctx.jobs.enqueue("message", JSON.parse(new TextDecoder().decode(bytes)));
	},
});
```

Der Handler handelt für einen Besucher. Erledige die Arbeit in einem Job, oder in `asSystem` oder `asUser`, sobald die Signatur stimmt.

**Gesendete Formulare.** Die App lehnt Formulare, reinen Text und Inhalte ohne Typ von anderen Websites ab, damit keine Seite im Namen eines Besuchers etwas senden kann. Die Server anderer Dienste senden keinen Header `Origin`. Eine solche Anfrage erreicht eine Route mit `auth: "public"` oder `"token"`, und sie gilt nie als angemeldeter Benutzer, auch nicht mit einem Sitzungs-Cookie. Eine Route mit `permission` lehnt sie ab.

## Dateien

**Dateien von Protokollen.** `ctx.attachments` arbeitet mit den Anhängen eines Protokolls, für den, für den dein Code handelt:

| Aufruf | Wirkung | Ein Benutzer braucht |
| --- | --- | --- |
| `list(protocolId)` | listet die Anhänge nach Namen; interne nur für den, der sie lesen darf | `core:protocol.read` |
| `read(protocolId, attachmentId)` | ein Anhang mit seinem Inhalt als Stream | `core:protocol.read`, für einen internen `core:protocol.read-internal` |
| `add({ protocolId, name, access, mime, body })` | fügt einen hinzu, aus Bytes oder einem Stream; mit `renameIfTaken` unter einem anderen Namen, wenn dieser vergeben ist | `core:attachment.upload` |
| `remove(protocolId, attachmentId)` | entfernt einen | `core:attachment.upload` |

Auf Systemebene brauchen `add` und `remove` den Eintrag `protocolAccess: ["attachments"]` im Manifest. Für alle gilt: Die Grenzen der Admins für Größe und Typen greifen, die Hooks laufen, und ein veröffentlichtes Protokoll behält seine Anhänge, wie sie sind. Eine Ablehnung ist ein Fehler, dessen `body.code` den Grund nennt, etwa `attachment-name-taken` oder `attachment-too-large`.

**Die eigenen Dateien deines Plugins** liegen in `ctx.storage` unter Schlüsseln, die du wählst: `put`, `get` für die ganze Datei, `read` für einen Stream, `list({ prefix, after, limit })` seitenweise und `delete`. Kein anderes Plugin sieht sie, und niemand prüft, wer fragt: Das ist deine Aufgabe.

Beide Streams kannst du unverändert in eine `Response` geben, sodass eine große Datei nie in den Speicher passen muss. Lies einen Stream zu Ende oder brich ihn ab.

```ts
handler: async (_input, { params }) => {
	const file = await ctx.attachments.read(params.protocol, params.file);
	if (!file) return new Response(null, { status: 404 });
	return new Response(file.body, {
		headers: {
			"content-type": file.mime,
			"content-disposition": "attachment",
		},
	});
},
```

## Umgebungsvariablen

Ein Plugin erklärt die Variablen, die es liest, in seinem Manifest, jede mit einem Valibot-Schema für ihren Wert: `env` für gewöhnliche Variablen und `secrets` für vertrauliche.

```ts
env: {
  MYORG_BUDGET_LIMIT: v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1)),
  MYORG_BUDGET_ALLOW_PRIVATE: outboundAllowList,
},
secrets: {
  MYORG_BUDGET_TOKEN: v.pipe(v.string(), v.minLength(20)),
},
```

Der Host liest jede Variable als Text, ohne umgebende Leerzeichen, oder als `undefined`, wenn sie nicht gesetzt oder leer ist, und prüft sie beim Start mit dem Schema. Ein Schema, das `undefined` annimmt, macht die Variable optional; eines, das es nicht annimmt, macht sie erforderlich. Ein Problem verhindert den Start und nennt die Variable, wie bei einer Variable des Hosts. `ctx.env` gibt dem Plugin die Ausgabe des Schemas, im Beispiel also eine Zahl für das Limit. Ein Geheimnis wird wie die Geheimnisse des Hosts gelesen: aus der Variable, aus einer Datei in `NAME_FILE` oder aus einem eingebundenen Geheimnis im Geheimnisverzeichnis, und sein Schema prüft den gelesenen Wert. Ein Name ist groß geschrieben, endet nicht auf `_FILE` und hat genau einen Eigentümer: der Build lehnt einen Namen ab, den ein anderes Plugin oder der Host schon deklariert.

Eine Erlaubnisliste für ausgehende Anfragen ist `outboundAllowList` aus dem SDK, ein Schema, dessen Ausgabe die geparste Richtlinie aus ADR 0067 ist. Ein Plugin hat höchstens eine, und `ctx.http` wendet sie an: eine private Adresse wird nur erreicht, wenn der Betreiber ihren Host dort nennt; ein Plugin ohne solche Liste bekommt weder private Adressen noch Klartext-HTTP. Die `CALDAV_ALLOW_PRIVATE` des Kalenders und die `PRINTER_ALLOW_PRIVATE` der Drucker sind so deklariert.

`defineServer` nimmt das Manifest entgegen, und `ctx.env` wird dadurch typisiert: jeder Name hat den Typ der Ausgabe seines Schemas, und ein Name, den das Manifest nicht deklariert, ist ein Typfehler:

```ts
// server.ts
import manifest from "./manifest.ts";

export default defineServer({
  manifest, // ctx.env.MYORG_BUDGET_LIMIT ist eine Zahl
  actions,
  setup: (ctx) => { /* … */ },
});
```

Ein Manifest ohne Variablen gibt `ctx.env` keine Namen.

## Programme

Manche Aufgaben brauchen ein Programm, das sich nicht einbündeln lässt, etwa einen Konverter. Nenne es im Block `tingbokPlugin` deiner `package.json`, mit einem Archiv für jede Plattform, für die das Image der App gebaut wird:

```json
"tingbokPlugin": {
	"id": "acme:convert",
	"manifest": "./manifest.ts",
	"server": "./server.ts",
	"binaries": {
		"convert": {
			"linux-x64": {
				"url": "https://example.org/convert/2.1/convert-2.1-linux-amd64.tar.gz",
				"sha256": "<64 Hexadezimalziffern>",
				"file": "convert-2.1/bin/convert"
			},
			"linux-arm64": {
				"url": "https://example.org/convert/2.1/convert-2.1-linux-arm64.tar.gz",
				"sha256": "<64 Hexadezimalziffern>",
				"file": "convert-2.1/bin/convert"
			}
		}
	}
}
```

- **Es wird beim Bauen der App geholt**, vom Image-Builder und von `npm run dev`, nie im laufenden Betrieb. Nur Images mit deinem Plugin enthalten es. Ein Build bricht ab, wenn das Archiv eine andere Prüfsumme hat oder du für seine Plattform keines nennst.
- **Das Archiv** ist eine `.tar.gz` unter einer `https:`-Adresse, deren Inhalt sich nie ändert. Nur `file` wird daraus genommen; das Programm darf also keine anderen Dateien des Archivs brauchen. Es muss im Image der App laufen, einem schlanken Debian: Nimm am besten ein statisch gelinktes.
- **Starte es über seinen Pfad:** `ctx.binaries.path("convert")`. Frage in `setup` danach: Fehlt das Programm, startet dein Plugin nicht, und seine Seite in der Administration sagt, warum.
- **Behandle es als Gast.** Gib jedem Lauf ein Zeitlimit, ein Speicherlimit und eine leere Umgebung, lass nur wenige gleichzeitig laufen, und übergib keine Texte auf der Kommandozeile, denn die kann jeder Prozess lesen.
- **In Tests** holt `fetchBinaries` aus `@tingbok/plugin-sdk/tooling` die Programme von `readPluginPackage(folder)` in einen Cache-Ordner, und `createTestHost({ binaries: { "acme:convert": paths } })` gibt sie dem Plugin.

## Komponenten bei Bedarf laden

Die Client-Einstiege aller aktiven Plugins laufen auf jeder Seite der App. Eine Komponente, die `client.ts` direkt importiert, wird deshalb überall heruntergeladen, auch wo niemand sie sieht. Umgib sie mit `lazy`, dann lädt der Browser sie, wenn eine Seite sie zum ersten Mal zeigt:

```ts
// client.ts
import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";

const PollPage = lazy(() => import("./PollPage.svelte"));

export default defineClient(({ ui }) => {
	ui.route("/polls/:id", PollPage, { title: m.title });
});
```

- **Verwende es für jede Komponente, die du registrierst**: Seiten, Slots, Widgets, Ansichten, Ersetzungen und Einstellungen. Sie nimmt dieselben Props und Bindungen wie die Komponente selbst, und auch der Server gibt sie aus; eine Seite funktioniert also weiterhin ohne JavaScript.
- **Halte `client.ts` klein.** Was es selbst importiert, liegt auf jeder Seite. Lege Namen und kleine Funktionen, die es mit einer Komponente teilt, in eine eigene Datei, getrennt von Prüfschemas und großen Bibliotheken.
- **Warte in einem Komponententest** auf den Inhalt (`await expect.element(…)`), statt die Seite gleich nach `render` zu lesen. Die Komponenten müssen wie in der App übersetzt werden: `svelte({ compilerOptions: { experimental: { async: true } } })` in deiner `vitest.config.ts`, wie in der Vorlage.
- **`bind:this` erreicht die Komponente** hinter `lazy` nicht.

## Slots

`ctx.ui.slot(name, component, { order, when })` in `defineClient` fügt eine Komponente deines Plugins an einer Stelle der App ein. Mehrere Plugins können denselben Slot nutzen; `order` sortiert die Einträge, und `when` ist eine Funktion, die deinen ausblendet, solange sie `false` liefert. Slots sind Client-Komponenten: Sie brauchen JavaScript und laden ihre Daten über deine Aktionen. Der Typ `SlotProps` des SDK nennt jeden Slot mit seinen Props, und `SlotComponent<"protocol.sidebar">` ist der Typ einer Komponente dafür.

| Slot | Ort | Props |
| --- | --- | --- |
| `nav.main` | das Suchfeld der Navigation, für angemeldete Personen | keine |
| `nav.user` | das Menü der angemeldeten Person, vor „Abmelden“ | `Item`: Stelle jeden Eintrag damit dar (`<Item href="…">…</Item>`), damit er mit den Tasten des Menüs funktioniert. Der Slot wird für breite und für schmale Bildschirme dargestellt; vermeide also feste IDs |
| `dashboard.widget` | ein Abschnitt der Startseite (auch `ctx.ui.dashboardWidget`) | keine |
| `protocol.header` | unter dem Titel einer Protokollseite | `protocolId`, `typeId`, `status`, `canEdit`, `canReadInternal` |
| `protocol.downloads` | nach den Download-Links einer Protokollseite und ihrer öffentlichen Seite | `protocolId`, `typeId`, `slug`, `status`, `canReadInternal` (auf der öffentlichen Seite nie) |
| `protocol.sidebar` | neben dem Text einer Protokollseite, auf schmalen Bildschirmen darunter, bei den Editoren und bei der Leseansicht | wie `protocol.header`, dazu `editing`: ob die Editoren geöffnet sind |
| `protocol.toolbar` | die Aktionen über dem Text einer Protokollseite | `protocolId`, `hasInternal`, `canEdit` |
| `protocol.footer` | das Ende einer Protokollseite, bei den Editoren und bei der Leseansicht | wie `protocol.header` |
| `protocol.view.footer` | direkt unter der Leseansicht | `protocolId`, `typeId`, `status`, `canEdit`: hier, ob die lesende Person `core:protocol.edit` hat, unabhängig vom Status |
| `editor.toolbar.insert` | die Werkzeugleiste des visuellen Editors nach dem Einfügen-Menü und der Anfang der Leiste des Quelltexteditors | `protocolId`, `editor` (`visual` oder `source`), `canEdit`, `Tool`, `insert` |
| `editor.toolbar.extra` | das Ende beider Werkzeugleisten | wie `editor.toolbar.insert` |
| `agenda.item.actions` | unter der Überschrift jedes Tagesordnungspunkts, in der Leseansicht und in der Vorschau der Editoren (nicht in deren öffentlicher Fassung) | `protocolId`, `anchor` (wie `ctx.protocols.appendToItem` ihn nimmt), `title`, `canEdit` |
| `block.actions:<lang>` | unter einem Block dieses Typs in der Vorschau der Editoren | `protocolId`, `lang`, `source`, `attributes`, `body` |
| `type.form.section` | ein Abschnitt im Formular des Sitzungstyps | `TypeFormSectionProps` |
| `settings.admin`, `settings.user` | dein Abschnitt der Administration und der persönlichen Einstellungen (nutze `ctx.ui.settingsPanel`) | keine |
| `settings.widget:<name>` | das Bedienelement einer Einstellung (nutze `ctx.ui.settingWidget`) | `SettingWidgetProps` |
| `docs.sidebar` | das Ende der Seitenleiste der Dokumentation | keine |
| `public.header` | der Kopf der öffentlichen Seiten | keine |

- **Die Rechte dienen nur der Anzeige.** `canEdit` und `canReadInternal` sagen dir, was du zeigen sollst. Deine Aktionen prüfen die Rechte noch einmal.
- **Zeige nichts, wenn es nichts zu zeigen gibt.** Auch wer keinen internen Zugriff hat, sieht die Seitenleiste eines veröffentlichten Protokolls. Hat dein Bereich nichts für diese Person, gib gar kein Element aus; die App blendet die Seitenleiste und die Aktionen eines Tagesordnungspunkts aus, wenn sie leer sind.
- **Downloads sind einfache Links** (`<A standalone href="…">`) auf eine eigene [Route](#http-routen). Beide Seiten werden auf dem Server ausgegeben und funktionieren ohne JavaScript; lade in der Komponente also nichts nach.
- **Knöpfe der Werkzeugleisten** nutzen das übergebene `Tool`; so sehen sie aus wie die anderen und sind mit den Pfeiltasten erreichbar: `<Tool label={m.add()} disabled={!canEdit} onclick={() => insert(text)} />`. `pressed` macht daraus einen Schalter. `insert` setzt Markdown als eigenen Block hinter den Block mit der Schreibmarke und tut nichts, solange der Text schreibgeschützt ist.

**Symbole.** Wo das SDK ein `icon` nimmt (ein Navigationseintrag, ein Suchergebnis oder dessen Kennzeichen, ein Eintrag des Einfügen-Menüs), ist es entweder ein Name aus dem Satz des SDK (`archive`, `calendar`, `check`, `clock`, `file-text`, `gavel`, `list-checks`, `note`, `paperclip`, `pin`, `plus`, `square-check`, `square-pen`, `star`, `user`, `users` und weitere, siehe `icons` in `@tingbok/plugin-sdk/ui`) oder die Pfaddaten einer eigenen Zeichnung für eine Fläche von 16 × 16, etwa `"M2 2h12v12H2z"`. Ein unbekannter Name zeichnet nichts. Ein Symbol trägt nie allein die Bedeutung. In eigenen Komponenten zeichnest du eines mit `<Icon name="star" />`.

**Wiederkehrende Termine.** `@tingbok/plugin-sdk/recurrence` enthält die Regeln, die die App versteht, eine Teilmenge von RFC 5545: `parseRule` und `formatRule` lesen und schreiben sie, `parseRecurrence` prüft eine Regel mit ihrem Beginn, und `firstOccurrences`, `nextOccurrences` und `occurrencesBetween` liefern die Termine als Wanduhr-Werte. Mit `<RecurrenceBuilder bind:form />` stellt man eine Regel zusammen; `newRecurrenceForm` und `formFromRecurrence` liefern sein `form`, und `recurrenceFromForm` gibt die Regel zurück. Hat dein Formular selbst einen Beginn, lass die Felder dafür mit `startFields={false}` weg und gib Änderungen an `moveRecurrenceForm`.

## Teile der App ersetzen

`ctx.ui.override(name, component)` ersetzt eine Komponente der App durch deine. Der Typ `ReplaceableProps` des SDK nennt die Komponenten und ihre Props:

| Komponente | Was sie ist | Was deine ausgeben muss |
| --- | --- | --- |
| `ProtocolHeader` | der Titel einer Protokollseite mit dem Status und die Kennzeichen der Plugins | `title` als einzige `h1` der Seite und den Status |
| `ProtocolRow` | eine Zeile der Protokollliste | eine `TableRow` mit vier Zellen: das Datum, das Protokoll (ein Link auf `href`), sein Typ und sein Status |

Deine Komponente bekommt dieselben Props und die ersetzte Komponente als `Original`. Ergänze möglichst das Original, denn dann vertragen sich die Ersetzungen mehrerer Plugins (das zuletzt geladene Plugin liegt außen):

```svelte
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";

	const { Original, ...props }: OverrideProps<"ProtocolHeader"> = $props();
</script>

<Original {...props} />
<p>{m.signed_by({ count: 2 })}</p>
```

Eine Ersetzung wird auch auf dem Server ausgegeben und muss deshalb ohne JavaScript funktionieren. Die Knöpfe und Links einer Protokollseite (starten, zusammenstellen, veröffentlichen, Fassungen, Downloads) gehören nicht zum Kopf; eine Ersetzung kann sie also nicht entfernen. Willst du einer Seite nur etwas hinzufügen, ist ein Slot wie `protocol.header` einfacher.

## Deine Blöcke Lesenden zeigen

`ctx.ui.render(lang, component)` zeichnet einen Blocktyp in der Vorschau der Editoren. Auf der Leseseite eines Protokolls und auf seiner öffentlichen Seite zeichnet ihn eine zweite Komponente, die Ansicht. Diese Seiten funktionieren ohne JavaScript, deshalb wird die Ansicht auf dem Server gerendert, mit Daten, die dein Servereinstieg vorher lädt:

```ts
// client.ts
ui.render("poll", PollEditor, { view: PollView });

// server.ts
ctx.views.define<PollData>("poll", {
	load: async ({ protocolId, blocks }) => {
		const results = await resultsOf(protocolId);
		return blocks.map(({ attributes }) => results.get(String(attributes.id)) ?? {});
	},
});
```

```svelte
<!-- PollView.svelte -->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import type { PollData } from "./types.ts";

	const { attributes, body, data }: BlockViewProps<PollData> = $props();
</script>
```

- **`load` läuft einmal je Seite und Blocktyp**, mit allen Blöcken dieses Typs, und antwortet mit einer Liste mit einem Eintrag je Block in derselben Reihenfolge. Komm mit wenigen Abfragen aus: Die Seite wartet darauf, höchstens drei Sekunden.
- **Es läuft für die Person, die die Seite liest**, also antworten `ctx.protocols` und die Exporte anderer Plugins für sie. Die öffentliche Seite ist für alle gleich, deshalb läuft es dort immer für einen anonymen Besuch, auch wenn jemand angemeldet ist. Unter `ctx.asSystem` entscheidest du selbst, was die lesende Person sehen darf.
- **Die Antwort wird an den Browser gesendet**, auch die Teile, die deine Ansicht nicht zeigt. Antworte mit einfachen Daten und Temporal-Werten.
- **`version` sagt, welcher Text gezeigt wird.** In der Version `public` fehlen die Blöcke aus internen Teilen. Wer internen Zugriff hat, kann beide öffnen.
- **Eine Ansicht zeigt, sie bearbeitet nicht.** Sie bekommt kein `source`. Lade nichts über Aktionen nach, denn ohne JavaScript ist dann nichts da, und ein anonymer Besuch darf keine aufrufen. Verlinke eine eigene Seite nur, wenn die lesende Person sie öffnen darf.
- **Ohne Ansicht oder wenn das Laden fehlschlägt, zu lange dauert oder die falsche Zahl an Einträgen liefert**, zeigt die Seite den Typ des Blocks, seine Felder und seinen Text. Der Fehler steht im Protokoll des Servers. Eine Ansicht, die keine Daten braucht, braucht auch kein `load`; `data` ist dann `undefined`.
- **Teste es** mit `host.surfaces(id).views` aus dem Testkit, auch für jemanden ohne Rechte. Die Konformitätstests prüfen, dass ein anonymer Besuch keinen internen Text bekommt und dass jedes `load` zu einem Blocktyp deines Manifests gehört.

## Eigene Seiten für andere Plugins öffnen

Auch deine Seiten und Karten können Slots und ersetzbare Komponenten haben. Nenne sie im Manifest, gib ihren Props Typen und stelle sie mit den Komponenten des SDK dar:

```ts
// manifest.ts
slots: [{ name: "entry.actions" }],
components: [{ name: "EntryRow" }],

// types.ts
declare module "@tingbok/plugin-sdk" {
	interface PluginSlots {
		"acme:budget/entry.actions": { entryId: string };
	}
	interface PluginComponents {
		"acme:budget/EntryRow": { entryId: string; amount: string };
	}
}
```

```svelte
<script lang="ts">
	import { Replaceable, Slot } from "@tingbok/plugin-sdk/client";
	import EntryRow from "./EntryRow.svelte";
</script>

<Replaceable key="acme:budget/EntryRow" component={EntryRow} props={entry} />
<Slot name="acme:budget/entry.actions" props={{ entryId: entry.entryId }} />
```

Ein anderes Plugin nutzt sie wie die der App: `ctx.ui.slot("acme:budget/entry.actions", Action)` und `ctx.ui.override("acme:budget/EntryRow", Row)`. Für die Props importiert es deine `types.ts`, und es nennt dein Plugin als optionale Abhängigkeit. Was es hinzufügt, fehlt, solange dein Plugin deaktiviert ist oder seine Version außerhalb des angegebenen Bereichs liegt.

- **Namen** lauten `<plugin id>/<name>`: Ein Slot heißt wie ein Hook-Punkt, eine Komponente beginnt mit einem Großbuchstaben.
- **Sie gehören zu deiner öffentlichen API.** Wenn du einen entfernst, brauchst du eine neue Hauptversion (vor 1.0 eine Nebenversion); das findet die Versionsprüfung. Eine Änderung der Props sieht sie nicht, erhöhe die Version dann selbst.
- **`npm run plugin:versions`** (`tingbok-plugin check` in deinem eigenen Repository) warnt vor einem Slot oder einer Komponente, die im Manifest steht und nirgends dargestellt wird. In der Entwicklung nennt die Konsole des Browsers einen Slot oder eine Komponente, die verwendet wird und nicht im Manifest steht.
- **Übergib IDs statt Daten.** Die Komponente des anderen Plugins fragt dann deine Exporte oder Aktionen, und diese prüfen die Rechte der Person.

## Die Editoren erweitern

`ctx.ui.editor.extension({ visual, source })` erweitert den visuellen Editor, den Quelltexteditor oder beide. Jeder Teil ist ein eigenes Modul mit einer Funktion als Standardexport. Die App lädt es, wenn ein Editor dieser Art geöffnet wird; die Bibliotheken der Editoren liegen also nicht auf jeder Seite:

```ts
// client.ts
ui.editor.extension({
	visual: () => import("./visual.ts"),
	source: () => import("./source.ts"),
});
```

```ts
// visual.ts
import {
	pmKeymap,
	type VisualEditorSetup,
} from "@tingbok/plugin-sdk/editor";

const setup: VisualEditorSetup = ({ announce }) => ({
	plugins: [
		pmKeymap.keymap({
			"Mod-Shift-y": () => {
				announce(m.done());
				return true;
			},
		}),
	],
});
export default setup;
```

- **Importiere die Bibliotheken aus `@tingbok/plugin-sdk/editor`** (`pmState`, `pmView`, `cmState`, `cmView` und weitere) und nur in diesen Modulen. ProseMirror und CodeMirror vergleichen Klassen; eine zweite Kopie funktioniert deshalb nicht. In einem eigenen Repository installiert das Plugin sie als Entwicklungsabhängigkeiten für seine Typen und Tests: `@tiptap/pm` und `@codemirror/autocomplete`, `commands`, `language`, `lint`, `state` und `view`, denn dieser Einstieg braucht alle. Der Build der App verwendet immer die Kopien der App vom SDK und seinen Peer-Abhängigkeiten, nie die des Plugins.
- **Die Funktion bekommt** `protocolId`, `locale`, `timeZone`, `isReadOnly()` (frage jedes Mal, es ändert sich), `announce(message)` für Screenreader, `actions(id)` für die Aktionen deines Plugins (wie `usePluginActions` sie einer Komponente gibt) und im visuellen Editor `setField(getPos, key, value)`, das ein Feld des Blocks schreibt, den eine Knotenansicht zeigt.
- **Der visuelle Teil liefert** `plugins` (ProseMirror-Plugins: Tasten, Dekorationen, eigener Zustand) und `nodeViews` (deine eigene Ansicht eines Blocktyps, nach seinem `lang`, anstelle des erzeugten Formulars).
- **Der Quelltextteil liefert** eine CodeMirror-Erweiterung. Sie kommt nach denen der App; umgib sie mit `cmState.Prec`, wenn sie zuerst kommen muss.
- **Der Markdown-Text ist das Dokument.** Eine Erweiterung kann keine Knoten- oder Auszeichnungstypen hinzufügen, und ein ProseMirror-Plugin mit `appendTransaction` oder `filterTransaction` wird abgelehnt. Um den Text zu ändern, sende eine Transaktion über die Ansicht; sie wird wie eine Eingabe in den Text geschrieben, und das Rückgängigmachen der App nimmt sie zurück. Danach wird die Ansicht neu aus dem Text gezeichnet; `apply` deines Plugins sieht also zuerst die Änderung und danach die Metadaten, die du für dein Plugin gesetzt hast. Eine abgelehnte Änderung, etwa bei gesperrter Tagesordnung, kommt ohne Metadaten an.
- **Eine Erweiterung, die sich nicht laden oder einfügen lässt, wird weggelassen**, mit einem Fehler in der Konsole des Browsers, und der Editor funktioniert ohne sie. Ein Plugin, das erst später scheitert, während jemand schreibt, wird nicht abgefangen; teste es also.

`ctx.ui.editor.fieldWidget(lang, field, component)` ersetzt das Bedienelement eines Felds in dem Formular, das der visuelle Editor für einen Blocktyp zeigt, deinen oder den eines anderen Plugins. Die Komponente bekommt `FieldWidgetProps`: Gib deinem Eingabefeld die `id`, damit die Beschriftung des Formulars zu ihm gehört, zeige `value` und rufe `onchange` mit dem neuen Wert auf (`undefined` entfernt das Feld). Der Wert kommt aus dem Text und kann deshalb jeden Typ haben. Scheitert die Komponente, zeigt das Formular sein eigenes Bedienelement.

## Verfügbarkeit in der Navigation

`ctx.availability.define(name, predicate)` in `defineServer` erklärt eine Ja-Nein-Antwort für die angemeldete Person. Die Funktion läuft für diese Person, bekommt sie als Argument (`{ kind, id? }`) und läuft bei jeder Anfrage der App; halte sie also billig. Wirft sie einen Fehler oder antwortet sie nicht mit `true`, gilt das als nicht verfügbar. Der Client liest seine Antwort mit `ctx.availability(name)` in `defineClient` und gibt sie als `when` eines `ui.navItem` weiter. Der Schlüssel ist `<plugin>/<name>`; ohne Anmeldung gibt es keine Antworten, und ein unbekannter Name ist nicht verfügbar. Ein Beispiel ist der Link zu den Druckaufträgen des Drucker-Plugins.

## Datenbestände

Ein Plugin, das Daten über Personen, Protokolle oder Sitzungsarten hält, beschreibt jeden seiner Datenbestände mit `ctx.datasets.register(definition)` in `defineServer`. Aufbewahrungsfristen, der Gesamtexport, der Import und der Export der Daten einer Person arbeiten über diese Beschreibungen und lesen nie deine Tabellen. Der Schlüssel ist `<plugin>/<name>`, und `name` ist ein kleingeschriebenes Wort.

```ts
datasets.register({
	name: "notes",
	label: m.dataset_notes,
	owners: ["person", "protocol"], // wonach sich die Einträge auflisten lassen
	schemaVersion: 1, // erhöhen, wenn sich der Aufbau von `data` ändert
	schema: v.object({ title: v.string(), author: v.nullable(v.string()) }),
	list: async ({ limit, cursor, owner, olderThan }, { db }) => ({ refs, cursor: next }),
	export: async (ids, { db }) => records,
	purge: { effect: "delete", run: async (ids, { db, actor, dryRun }) => purgedIds }, // optional
	import: async (records, { db, actor, dryRun }) => ({ created, updated, unchanged, errors }), // optional
	disclose: async ({ data }, { db, subject }) => ({ data, others: 0, internal: 0 }), // optional
	summarize: ({ data }, options) =>
		summarySection(m.note({}, options), [[m.note_title({}, options), data.title]]), // optional, Markdown
	title: (record) => record.data.title, // optional, ein kurzer Name für Listen
});
```

- Ein **Eintrag** ist `{ id, at, owners, createdAt?, updatedAt?, data }`. `at` ist der Zeitpunkt, ab dem sein Alter zählt; was er bedeutet, beschreibst du für deinen Datenbestand (ein Sitzungsdatum, die letzte Aktivität, ein Versandzeitpunkt). `owners` nennt die IDs dessen, wozu er gehört, nach Art: `person`, `protocol`, `meetingType` oder `user` (die ID eines Kontos). `data` enthält nur JSON-Werte und passt zu `schema`. Das Schema ist der dokumentierte Aufbau des Exports.
- **`list`** liefert eine Seite von Verweisen (`{ id, at, owners }`), höchstens `limit` (1 bis 1000), und einen `cursor`, wenn es weitere gibt. Die Antwort hält sich an die Anfrage: nur die Einträge des genannten Eigentümers und nur Einträge, deren `at` vor `olderThan` liegt.
- **`export`** liefert die Einträge der übergebenen IDs und lässt unbekannte IDs weg.
- **`purge`** wendet seine Wirkung an und liefert die geänderten IDs. `delete` entfernt die Einträge. `forget` entfernt die personenbezogenen Daten, danach wird ein Eintrag nicht mehr für seine Person aufgelistet; dafür braucht der Datenbestand die Eigentümerart `person`. Eine bereits bereinigte ID wird übersprungen.
- **`import`** legt Einträge an oder ändert sie; ihre Daten hat der Host schon geprüft. Ein zweiter Import derselben Einträge meldet sie als `unchanged`. Ein Eintrag, den du nicht importieren kannst, ist ein Fehler mit einem `I18nKey` als Grund.
- Jede Funktion bekommt `db`, eine Transaktion auf deiner eigenen Verbindung, und ist idempotent: Ein wiederholter Aufruf ändert nichts weiter. Für einen **Probelauf** führt der Host deine Funktion wie echt aus und rollt die Transaktion danach zurück. `dryRun` ist dann `true`; überspringe also, was außerhalb der Datenbank geschieht (gespeicherte Dateien, eingereihte Jobs).

**Der Datenexport** im Verwaltungsbereich schreibt jeden Datenbestand der laufenden Plugins nach `data/<ns>.<name>/<datenbestand>.jsonl`, einen Eintrag je Zeile, nur für Administratoren. Schreibe nie ein Passwort, ein Token oder ein anderes Geheimnis in `data`. Daten, die sich aus dem Text der Protokolle neu aufbauen lassen (eine Projektion), werden nicht exportiert: Setze bei ihrem Datenbestand `bulkExport: false`. Der Datenbestand lohnt sich trotzdem, denn er zeigt, welche Personen die Daten nennen.

**Der Export der Daten einer Person** (auf der Karte der Person im Plugin Personen) fragt jeden Datenbestand mit der Eigentümerart `person` oder `user` nach den Einträgen einer Person. Die Datei bekommt diese Person, deshalb entscheidet der Datenbestand, was darin stehen darf:

- **`disclose(record, { db, subject })`** liefert `{ data, others, internal }`. `subject` enthält alle IDs der Person (`person` und `user`). Entferne alles, was andere nennt, und zähle es in `others`. Die Funktion läuft für den Benutzer, der exportiert: Entferne Text, den er nicht lesen darf (frage `ctx.access.canReadInternal`), und zähle ihn in `internal`. Die Daten müssen weiter zu `schema` passen; ein Feld, das du entfernen kannst, muss also `null` erlauben. Ein Datenbestand ohne `disclose` wird als nicht enthalten genannt, und seine Einträge werden nie weitergegeben.
- **`summarize(record, options)`** bekommt den bereinigten Eintrag und liefert Markdown für die Person. Gib `options` (`locale` und `timeZone`) an deine Nachrichtenfunktionen weiter. `summarySection(titel, felder)` aus dem SDK schreibt eine Überschrift und eine Zeile je Feld, lässt leere Werte weg und maskiert den Text.

**Die Aufbewahrung** bietet für jeden Datenbestand mit `purge` Regeln nach Alter an; überlege dir also `at` und die Wirkung gut. Ein Datenbestand mit der Eigentümerart `meetingType` bekommt Regeln je Sitzungsart. Ein Eintrag, der ein Protokoll mit rechtlicher Sperre nennt, wird nicht bereinigt, und eine Person, die ein Datenbestand als Eigentümer nennt, wird nicht durch eine Regel vergessen.

**Die Datenbestände anderer aufrufen.** Ein Plugin, das mit den Daten des Kerns und anderer Plugins arbeitet, gibt im Manifest `datasetAccess` an: `"read"`, oder `"purge"` zum Lesen und Bereinigen. Admins sehen das auf der Plugin-Seite. Dann hat `ctx.datasets` diese Aufrufe; ohne die Angabe werfen sie einen `DatasetAccessError`:

- `all()` nennt die Datenbestände des Kerns (`core/<name>`) und der laufenden Plugins und was jeder unterstützt.
- `list(key, query)` und `export(key, ids)` liefern Verweise und Einträge.
- `titles(key, ids)` liefert einen kurzen Namen je Eintrag: den `title` des Datenbestands oder die ID.
- `disclose(key, { ids, subject, locale, timeZone })` liefert die Einträge dieser IDs so, wie die Person sie bekommen darf, mit `others`, `internal` und der `summary`. Einträge, die nicht zur Person gehören, fehlen; bei einem Datenbestand ohne `disclose` (`discloses` in `all()`) wirft der Aufruf einen Fehler.
- `purge(key, { ids, dryRun })` liefert die geänderten IDs. Der Host schreibt für eine Bereinigung, die etwas geändert hat, einen Eintrag ins Prüfprotokoll.

Jeder Aufruf hat eine eigene Transaktion auf der Verbindung des Eigentümers. Er ist nie atomar mit deinen eigenen Änderungen; sorge also dafür, dass sich jeder Schritt wiederholen lässt.

Der Host prüft die Antworten: Ein Verweis außerhalb der Anfrage, eine exportierte ID, nach der nicht gefragt wurde, oder Daten, die nicht zum Schema passen, sind ein Fehler im Plugin.

**Tests.** `host.datasets` ruft deine Datenbestände über denselben Ablauf auf wie die Anwendung. `datasetChecks` liefert je Datenbestand eine Reihe von Prüfungen. `setup` baut für jede Prüfung einen frischen Host mit geschriebenen Einträgen, einige älter als `cutoff` und einige nicht, und nennt für jede Eigentümerart einen Eigentümer einiger, aber nicht aller Einträge:

```ts
for (const check of datasetChecks({
	dataset: "acme:budget/notes",
	setup: async () => ({ host: await freshHostWithNotes(), cutoff, owners: { person: "p-1", protocol: "r-1" } }),
})) {
	it(check.name, check.run);
}
```

Sie prüfen das Blättern ohne Wiederholungen, die Filter nach Alter und Eigentümer, den Export gegen das Schema, dass Probeläufe nichts ändern und dasselbe melden wie der echte Lauf, die Wirkung des Bereinigens und ein zweites Bereinigen, und dass ein Export unverändert wieder importiert wird.

## Alles, was der Kontext bietet

Eine Übersicht zum Nachschlagen; genau beschreiben die Deklarationen im SDK jeden Aufruf. Was von Rechten abhängt, antwortet für den, [für den dein Code handelt](#mit-wessen-rechten-dein-code-läuft); ihn meint unten „dieser“.

**Auf dem Server**, in `setup(ctx)` von `defineServer`:

| Teil | Wofür |
| --- | --- |
| `ctx.id`, `ctx.version` | ID und Version deines Plugins |
| `ctx.config` | Angaben zur Instanz, etwa `baseUrl` |
| `ctx.env` | deine [Umgebungsvariablen](#umgebungsvariablen), wie ihre Schemas sie lesen |
| `ctx.logger` | das Protokoll der App nach Stufe (`info`, `warn`, `error` und weitere); schreibe nie Geheimnisse oder persönliche Daten hinein |
| `ctx.actor`, `ctx.asSystem`, `ctx.asUser`, `ctx.asAnonymous` | [mit wessen Rechten dein Code läuft](#mit-wessen-rechten-dein-code-läuft) |
| `ctx.permissions.allows` | ob dieser eine Berechtigung hat; mit `resource: { protocolId }` oder `{ typeId }` für ein Protokoll oder eine Sitzungsart, was Berechtigungen wie `core:protocol.create` brauchen |
| `ctx.access.canRead`, `ctx.access.canReadInternal`, `ctx.access.canEdit` | was dieser mit einem Protokoll darf |
| `ctx.db` | deine eigenen Tabellen, mit Drizzle; die des Kerns sind nicht erreichbar |
| `ctx.settings.global`, `ctx.settings.user`, `ctx.settings.type` | deine Einstellungen für die Instanz, einen Benutzer und eine Sitzungsart, jeweils mit `get()` und `set(patch)` |
| `ctx.actions.define` | eine Aktion, die deine Komponenten aufrufen, in `actions.ts` mit ihren Schemas deklariert |
| `ctx.routes.add` | eine [HTTP-Route](#http-routen) |
| `ctx.jobs.define`, `ctx.jobs.enqueue`, `ctx.jobs.cancel` | Arbeit im Hintergrund, auf irgendeiner Instanz. Mit einem `key` wartet ein Job nur einmal, `startAfter` verschiebt ihn, und ein fehlgeschlagener läuft noch einmal; er muss also wiederholbar sein. Jeder Fehlschlag steht mit dem Namen des Jobs im Log der Instanz |
| `ctx.hooks.before`, `ctx.hooks.after`, `ctx.hooks.wrap`, `ctx.hooks.resolve`, `ctx.hooks.collect` | Handler für die [Hook-Punkte](#hook-punkte-des-kerns) der App und anderer Plugins |
| `ctx.hooks.defineHook`, `ctx.hooks.run` | einen eigenen Hook-Punkt festlegen und seine Handler ausführen |
| `ctx.events.define` | ein eigenes Ereignis; `emit(tx, payload)` auf dem Ergebnis sendet es, sobald die Transaktion abgeschlossen ist, auch an Webhooks |
| `ctx.audit.write` | ein Eintrag im Audit-Protokoll, in deiner Transaktion |
| `ctx.cache.cached`, `ctx.cache.invalidate` | [ein Zwischenspeicher](#zwischenspeichern), den alle Instanzen gemeinsam leeren |
| `ctx.rateLimit.consume` | zählt eine Anfrage unter einem Schlüssel über alle Instanzen und sagt, ob sie im Rahmen liegt |
| `ctx.storage.put`, `ctx.storage.get`, `ctx.storage.read`, `ctx.storage.list`, `ctx.storage.delete` | [eigene Dateien](#dateien) |
| `ctx.attachments.list`, `ctx.attachments.read`, `ctx.attachments.add`, `ctx.attachments.remove` | die [Dateien von Protokollen](#dateien) |
| `ctx.secrets.seal`, `ctx.secrets.open` | verschlüsseln einen Wert vor dem Speichern, etwa ein Passwort, und entschlüsseln ihn. `scope` nennt den Ort, zu dem er gehört |
| `ctx.http.fetch` | Anfragen an andere Server: nur `https:` und öffentliche Adressen, sofern keine deiner Umgebungsvariablen mehr erlaubt |
| `ctx.binaries.path` | der Pfad eines [Programms](#programme), das dein Plugin mitbringt |
| `ctx.plugins.get`, `ctx.plugins.version`, `ctx.plugins.satisfies`, `ctx.plugins.extend` | [andere Plugins](#protokolle-zugriff-und-andere-plugins): ihre Exporte, ihre Version und die Anmeldung bei ihnen |
| `ctx.users.get`, `ctx.users.list`, `ctx.users.search`, `ctx.users.withGroups` | die Konten: eines, alle seitenweise, nach einem Teil des Namens und die aus SSO-Gruppen |
| `ctx.auth.localeOf` | die Sprache, die ein Benutzer gespeichert hat |
| `ctx.auth.confirmedUntil` | bis wann die Person [bestätigt hat, dass sie es ist](#eine-frische-anmeldung-verlangen), indem sie sich erneut angemeldet hat |
| `ctx.types.readable`, `ctx.types.readers` | die Sitzungsarten, die dieser lesen darf, und auf Systemebene, wer eine lesen darf |
| `ctx.protocols.get`, `ctx.protocols.getBySlug`, `ctx.protocols.getType` | ein Protokoll ohne seinen Text, über seine ID oder den letzten Teil seiner Adresse, und eine Sitzungsart |
| `ctx.protocols.find`, `ctx.protocols.listIds` | Protokolle nach Sitzungsart, Status und Datum, und die IDs aller, jeweils seitenweise |
| `ctx.protocols.readText`, `ctx.protocols.readTree`, `ctx.protocols.readAgenda` | der Markdown-Text, der eingelesene Text mit dem `access` jedes Teils und die Tagesordnungspunkte. Die ersten beiden nehmen `version: "public"` oder `"internal"` |
| `ctx.protocols.edit`, `ctx.protocols.editFrontMatter`, `ctx.protocols.editBlocks`, `ctx.protocols.appendToItem`, `ctx.protocols.issueIds`, `ctx.protocols.create`, `ctx.protocols.changeStatus`, `ctx.protocols.publish`, `ctx.protocols.unpublish`, `ctx.protocols.deletePlanned` | [Protokolle ändern](#protokolle-ändern) |
| `ctx.protocols.exportPdf`, `ctx.protocols.exportHtml`, `ctx.protocols.readStoredExport` | das PDF eines Protokolls oder eines Blocks (`stored` sagt, ob es die beim Veröffentlichen aufbewahrte Datei ist), die Seite, aus der es gedruckt wird, als HTML mit eingebetteten Bildern, und eine Datei, die du beim Veröffentlichen hinzugefügt hast |
| `ctx.text.toPlainText` | Markdown ohne seine Syntax, so wie die Suche es liest |
| `ctx.identity.assign` | gibt deinen Blöcken beim Kompilieren eines Protokolls ihre Nummern |
| `ctx.views.define` | die Daten [deiner Blöcke für Lesende](#deine-blöcke-lesenden-zeigen) |
| `ctx.live.define`, `ctx.live.notify` | [offene Seiten aktualisieren](#offene-seiten-aktualisieren) |
| `ctx.rules.fire` | startet die [Regeln](#regeln-von-sitzungsarten), die auf einen deiner Auslöser warten |
| `ctx.datasets.register`, and with `datasetAccess` `ctx.datasets.all`, `ctx.datasets.list`, `ctx.datasets.export`, `ctx.datasets.titles`, `ctx.datasets.disclose`, `ctx.datasets.purge` | [Datenbestände](#datenbestände): deine und die aller Plugins |
| `ctx.availability.define` | Antworten für das `when` eines [Navigationseintrags](#verfügbarkeit-in-der-navigation) |
| `ctx.time.getTimezone`, `ctx.languages` | die Zeitzone eines Protokolls, einer Sitzungsart oder eines Benutzers und die Sprachen der Instanz |
| `ctx.seo.site`, `ctx.seo.indexing`, `ctx.seo.registerSitemapSource` | der Name der Website, ob Suchmaschinen eine Seite aufnehmen dürfen, und deine öffentlichen Seiten für die Sitemap |

**Im Browser**, in der Funktion von `defineClient`:

| Teil | Wofür |
| --- | --- |
| `ctx.id`, `ctx.version`, `ctx.plugins.get`, `ctx.plugins.version`, `ctx.plugins.satisfies` | wie auf dem Server; die Exporte sind die aus der `client.ts` des anderen Plugins |
| `ctx.ui.route` | eine Seite unter `/x/<ns>/<name>/…` oder mit `public: true` eine unter `/p/x/…` für alle |
| `ctx.ui.navItem` | ein Link in der Navigation, mit Symbol und Bedingung. `href` ist ein Pfad der App, deine eigene Seite also `/x/<ns>/<name>` |
| `ctx.ui.slot`, `ctx.ui.override` | in die [Slots](#slots) von Seiten einfügen und [Teile ersetzen](#teile-der-app-ersetzen) |
| `ctx.ui.render` | zeigt deine Blöcke in der Vorschau und mit `view` auch [Lesenden](#deine-blöcke-lesenden-zeigen) |
| `ctx.ui.editor.extension`, `ctx.ui.editor.fieldWidget` | [die Editoren erweitern](#die-editoren-erweitern) und ein Feld im Formular eines Blocks selbst darstellen |
| `ctx.ui.settingsPanel`, `ctx.ui.settingWidget` | ein Abschnitt auf der Einstellungsseite der Benutzer oder Admins und ein Bedienelement für die [Einstellungsformulare](#einstellungsformulare) |
| `ctx.ui.dashboardWidget` | ein Kasten auf der Startseite |
| `ctx.availability` | die Antwort einer Bedingung deines Servers, für `when` |

Komponenten nehmen statt des Kontexts die Helfer aus `@tingbok/plugin-sdk/client`: `usePlugin`, `usePluginAccess` und `usePluginVersion` für andere Plugins, `usePluginActions` für die Aktionen des Servers, `useLive` für Änderungen sowie `Slot` und `Replaceable` für Seiten, die andere ergänzen können.

**Seiten werden zuerst auf dem Server dargestellt**, wo sich keine Aktion aufrufen lässt: Ein Aufruf dort endet in einer Fehlerseite. Lade in `onMount`, was eine Seite zeigt; auch Handler und `$effect` laufen nur im Browser. Für ein Formular, das ohne JavaScript funktioniert, nenne unter `pages` in `defineServer` eine Aktion: Der Server führt sie mit den Parametern der URL aus und übergibt der Seite die Antwort als `data`. Mehrere Felder mit demselben Namen, etwa angekreuzte Kästchen, kommen als ein Text mit Kommas an. Ein Aufruf ohne Parameter führt nichts aus, es sei denn, du nennst als `initial` eine zweite Aktion, zum Beispiel für die Auswahlmöglichkeiten des Formulars: `pages: { "/": { load: "query", initial: "filters" } }`.

## Signaturen

Das SDK nimmt ein Optionenobjekt statt drei oder mehr einzelner Argumente; so lässt sich später ein Parameter ergänzen, ohne dass ein Aufruf bricht. Ein Aufruf nennt, was er übergibt, zum Beispiel `ctx.protocols.editFrontMatter({ protocolId, key, change })` und `ctx.permissions.allows({ permission, resource })`. Zwei einzelne Argumente gibt es nur, wenn beide nötig und verschiedener Art sind, etwa ein Name und Nutzdaten.

## Einstellungsformulare

Der Host baut das Formular jedes Geltungsbereichs aus dessen Schema. Normalerweise ist ein Wert nicht gesetzt, wenn sein Feld leer ist; dann gilt der Standard des Schemas. In zwei Fällen genügt ein leeres Feld nicht:

- Ein optionaler Wahrheitswert oder eine optionale Liste mit `v.metadata({ inherit: true })` kann ungesetzt bleiben, für eine Einstellung, die einen anderen Geltungsbereich nur dann überschreibt, wenn jemand das möchte. Ein Wahrheitswert bietet dann „Wie der Standard“, „An“ und „Aus“; eine Liste hat ein Kästchen für einen eigenen Wert, der auch leer sein darf.
- Eine Zahl, die `null` sein darf, bietet zusätzlich „Ausgeschaltet“ und speichert dann `null`. Leer bedeutet weiterhin nicht gesetzt.

**Ein Wert je Sprache.** `perLanguage(v.string())` hält einen Text für jede Sprache, `perLanguage(v.object({ … }))` mehrere Felder. Das Formular zeigt sie einmal für jede Sprache der Instanz und speichert nur, was jemand ausgefüllt hat, als `{ en: …, fr: … }`. Welche Sprache einspringt, wenn eine fehlt, entscheidest du.

**Ein eigenes Bedienelement.** `v.metadata({ widget: "acme:quorum/room" })` an einem Text zeigt die Komponente, die du mit `ctx.ui.settingWidget("acme:quorum/room", RoomField)` registrierst, in den Einstellungen von Plugins und in den Regeln einer Sitzungsart. Sie bekommt `SettingWidgetProps`. Auch andere Plugins können sie nennen; solange dein Plugin ausgeschaltet ist, ist das Feld ein einfacher Text.

## Öffentliche API und Versionen

Die `version` eines Plugins beschreibt seine öffentliche API: die Exporte seiner Server- und Clienteinstiege, seine Aktionen und deren Berechtigungen, seine Ereignisse, Berechtigungen, Hook-Punkte, Schlüssel der Angaben, Syntaxbeiträge und Einstellungsschlüssel. `api.snapshot.json` neben `package.json` hält sie fest.

- Einen Teil der API zu entfernen oder zu ändern ist ein **Major**-Sprung, ab 1.0.
- Einen Teil zu ergänzen ist ein **Minor**-Sprung.
- Eine Korrektur, die keinen Teil der API ändert, ist ein **Patch**-Sprung; die Prüfung verlangt ihn nicht.
- **Vor 1.0 (0.x) darf jede Änderung Abhängige brechen**, wie es SemVer in der Entwicklungsphase erlaubt. Die Prüfung verlangt trotzdem für jede Änderung einen Minor-Sprung, damit die Version zeigt, dass sich etwas geändert hat. Wann 1.0.0 kommt, entscheidet die Autorin oder der Autor; ab dann gelten die Regeln oben.

**Abkündigung.** Markiere ab 1.0 ein Mitglied als `@deprecated`, und zwar im Release, bevor du es entfernst oder änderst, und sag, was es ersetzt. Die Prüfung nimmt die Entfernung dann ohne Kommentar hin. Ein nicht vorher markiertes Mitglied zu entfernen ist ebenfalls erlaubt (es kommt auf den Major-Sprung an), aber `plugin-versions` und `tingbok-plugin check` geben eine Warnung aus. So markieren lassen sich vorerst nur Exporte; `@deprecated` wird an der Deklaration eines Exports gelesen und funktioniert deshalb für einen Wert, den `setup` zurückgibt, genauso wie für einen als Export deklarierten. Ein Hook-Punkt oder eine Berechtigung im Manifest bekommt `deprecated: true`, ein Einstellungsschlüssel `v.metadata({ deprecated: true })` in seinem Schema. Der Schnappschuss führt sie in derselben Liste `deprecated`, und auch das Markieren verlangt keinen Versionssprung.

Schreibe den Schnappschuss nach einer Änderung aus dem Checkout des Hosts und committe ihn im Repository des Plugins:

```sh
node scripts/plugin-versions.ts --plugin ../budget --write
```

Prüfe das Plugin dann aus seinem Ordner:

```sh
npx tingbok-plugin check --host ../tingbok
```

Neben den Prüfungen des Ordners stellt das sicher, dass die `apiVersion` des Manifests das SDK des Hosts zulässt, dass der Schnappschuss aktuell ist und dass die Version auf den neuesten Release-Tag des Plugins folgt (`vX.Y.Z` oder `<Unterordner>/vX.Y.Z`). `BASE=<Commit oder Tag>` vergleicht mit einem anderen Commit, zum Beispiel auf einem Wartungsbranch. Ohne Release-Tag gilt das Plugin als neu; die CI muss die Tags also holen. Die Prüfung warnt außerdem vor einem Hook-Punkt, den das Manifest nennt und den dein Code nie auslöst.

Routen und Jobs gehören nicht zum Schnappschuss. Ein Typ wird so verglichen, wie TypeScript ihn ausgibt; einen Typalias umzubenennen zählt also als Änderung. Der Schnappschuss führt `setup` einmal mit Platzhalterdiensten aus: Benutze die Datenbank und andere Dienste des Hosts in Aktionen und Handlern, nie während `setup` läuft.

Die mitgelieferten Plugins dieses Repositorys folgen denselben Regeln, mit `npm run plugin:api` und `npm run plugin:versions` (der Job `plugin-versions` der CI).

## Ein Plugin veröffentlichen

Ein Release ist ein Git-Tag `vX.Y.Z`, dessen Manifest die `version` `X.Y.Z` hat.

1. Setze die Version in `manifest.ts` nach den Regeln oben und schreibe den Schnappschuss.
2. Führe `npm test` und `npx tingbok-plugin check --host ../tingbok` aus.
3. Committe, setze den Tag `vX.Y.Z` und pushe beides.
4. Beschreibe die Änderungen in den Notizen eines GitHub-Releases zu dem Tag; das ist das Änderungsprotokoll des Plugins.

Betreiber legen den Tag fest.

**Mehrere Plugins in einem Repository.** Gib jedem Plugin einen Ordner mit eigener `package.json`, eigener `package-lock.json` und eigener Version und setze seine Release-Tags als `<Unterordner>/vX.Y.Z`, zum Beispiel `budget/v1.2.0` für den Ordner `budget`. Betreiber schreiben weiterhin `github.com/acme/plugins/budget@v1.2.0`: Der Image-Builder und die Update-Prüfung suchen zuerst den Tag des Unterordners, dann den Tag `v1.2.0` des Repositorys. Ein Repository, das alle Plugins gemeinsam veröffentlicht, kann bei einfachen Tags `vX.Y.Z` bleiben. Ist das Repository ein npm-Workspace, erzeuge jede Lock-Datei mit `npm install --package-lock-only --workspaces=false` im Ordner des Plugins, denn sonst trägt npm das Plugin nur in die Lock-Datei der Wurzel ein. Pushe die Tags einzeln, wenn für jeden ein Workflow laufen soll: Bei mehr als drei Tags in einem Push startet GitHub keinen.

**Zusätzlich auf npm zu veröffentlichen** ist freiwillig. npm veröffentlicht `package-lock.json` nie; das Paket braucht deshalb eine Kopie davon als `npm-shrinkwrap.json`. Entferne vorher `"private": true` aus `package.json`. Committe die Kopie nicht.

```sh
cp package-lock.json npm-shrinkwrap.json
npm publish
rm npm-shrinkwrap.json
```

Ein Image-Build prüft das Plugin zuerst: ein gültiges Manifest, ein anderer Namensraum als `builtin`, eine `version` gleich dem Tag, eine `apiVersion`, die das SDK des Images zulässt, eine committete `package-lock.json` (bei einem npm-Paket eine veröffentlichte `npm-shrinkwrap.json`) und keine Laufzeitabhängigkeit, die sich nicht bündeln lässt (etwa ein natives Add-on).

## Dokumentation

Ein Plugin bringt seine eigene Anleitung mit. Lege Markdown-Dateien in `docs/<locale>/` ab und nenne den Ordner im Manifest:

```ts
docs: { dir: "docs" },
```

Solange das Plugin aktiviert ist, stehen seine Seiten unter `/docs/plugins/<namespace>/<name>`, und die Suche der Dokumentation findet sie. Die Datei, die wie das Plugin heißt (`docs/en/budget.md`), ist die Hauptseite; jede andere bekommt eine Adresse darunter. Wer liest, bekommt die Seite in der ersten seiner Sprachen, in der es sie gibt.

Jede Datei beginnt mit einem Kopf:

```yaml
---
title: Budget
order: 10
audience: user
---
```

- `title` ist der Name in der Navigation, `order` sortiert die Seiten des Plugins, und `audience` ist `user`, `admin` oder `developer`.
- Schreibe in jeder Sprache dieselben Überschriften in derselben Reihenfolge. Dann haben alle Sprachen die englischen Anker, und ein Link zu einem Abschnitt funktioniert in jeder.
- Verlinke eine andere Seite des Plugins über ihren Dateinamen (`rates.md#währungen`), mit dem Anker der Überschrift in dieser Datei.
- Die Seiten sind öffentlich, wie die ganze Dokumentation. Statt eines Bilds erscheint sein Alternativtext, und HTML-Tags werden weggelassen.

**Blocktypen im Spickzettel.** Der [Spickzettel](cheat-sheet.md) einer Instanz führt die Blöcke aller aktivierten Plugins auf. Beschreibe deine im Beitrag `syntax`:

```ts
syntax: {
	lang: "budget",
	schema: budgetSchema,
	docs: {
		description: m.docs_budget,
		example: "```budget\n---\namount: 500\n---\nA projector\n```",
		shorthand: "budget amount:500 A projector",
	},
	// …
},
```

`description` ist ein Text aus `messages/`, `example` das Markdown, das jemand schreiben würde, und `shorthand` eine optionale Zeile für einen Blocktyp mit `abbreviation`. Die Felder werden aus dem Schema gelesen. Markiere ein Feld, das nur die App schreibt, mit `v.metadata({ undocumented: true })`; dann fehlt es in der Liste.

## Was Lesende von deiner Syntax sehen

Diese Felder eines `syntax`-Beitrags wirken überall, wo ein Protokoll gezeigt wird: in der Vorschau, auf den Leseseiten und im PDF.

- **`checkboxStates`** ergänzen Status für Aufgabenzeilen: `{ char: ">", status: "deferred", label: m.deferred, icon: "clock" }` macht aus `- [>] Max anrufen` eine Aufgabe, die mit dem Symbol und der Beschriftung beginnt. Das PDF druckt nur die Beschriftung.
- **`identity.resolve(id)`** antwortet mit dem, was für einen Verweis `[[ID]]` deines Namensraums steht, meist `referenceLink(id, href)` aus dem SDK. Ohne Antwort bleibt der Verweis, wie er geschrieben ist. Die Funktion kennt nur die ID, für alle Lesenden gleich; gib also nichts Vertrauliches zurück. Auf der öffentlichen Seite und im PDF erscheint ein Link in die App nur als Text, denn wer dort liest, hat vielleicht kein Konto.
- **`transforms`** sind Durchläufe über den gelesenen Text, zum Beispiel für eine Summe, die ein Block zeigt. Sie bekommen eine Kopie: Der Text ändert sich nie, und `ctx.protocols.readTree` sieht sie nicht. Dein `index`-Handler schon. Ein Durchlauf darf ändern, was die obersten Knoten enthalten, aber keine obersten Knoten hinzufügen, entfernen, verschieben oder in einen anderen Typ verwandeln. In der öffentlichen Fassung enthält der Baum nur die öffentlichen Teile.

Was hier scheitert, wird protokolliert und weggelassen; das Protokoll erscheint ohne es.

## Lint-Regeln

Der Beitrag `syntax` eines Blocktyps kann in `lintRules` Regeln erklären. Die Editoren zeigen ihre Meldungen neben denen des Kerns, und je nach Stufe verhindern sie die Veröffentlichung. Eine Regel hat:

- `id`: `<pluginId>/<regel>` in deinem eigenen Namensraum, der Name der Regel in Kebab-Schreibweise (`acme:style/phrase`). Der Host lehnt eine Regel außerhalb des Namensraums ab, ebenso eine ID oder einen Alias, die schon vergeben sind, und unbekannte Werte für Stufe, Geltungsbereich oder Instanzen.
- `level`: `info`, `warn`, `error` oder `critical`. Allein die Stufe entscheidet, ob sich eine Meldung ignorieren lässt: `critical` nie, die anderen immer (ein `error` nur mit Begründung). Der Host setzt die Stufe aus der Erklärung.
- `scope`: `block` läuft je Tagesordnungsblock einmal über dessen Knoten; `document` (der Standard) läuft einmal über den ganzen Baum.
- `instances`: `static` (der Standard) oder `dynamic`. Eine dynamische Regel darf in jeder Meldung eine Instanz nennen (`acme:style/phrase:asap`), zum Beispiel eine eingestellte Formulierung; die Instanz ist klein geschrieben, höchstens 64 Zeichen lang und passt auf `[a-z0-9][a-z0-9-]*`. Eine statische Regel darf keine nennen.
- `aliases`: frühere IDs, die in Ignorierungen noch stehen dürfen. Eine Meldung nennt nie einen Alias.
- `check(tree, ctx)`: gibt Meldungen zurück, jede mit `ruleId`, `anchor.offsets` und einer `message` (Textschlüssel und Eingaben). Gib die Positionen an; die Zeilen leitet der Host daraus ab. Die Eingaben dürfen nur der Text der Meldung selbst, Konstanten der Registrierung und öffentliche Metadaten sein, nie anderer Text des Dokuments.
- `quickFixes(diagnostic, tree, ctx)`: optionale Korrekturen für eine Meldung, jede mit fester `id`, einem `label` und `apply(tree, ctx)`. Der Editor ruft die Funktion auf, wenn jemand das Menü der Meldung öffnet.

Eine Regel ohne `check` wird von `lintBody` ihres Blocktyps gemeldet (siehe `body: "text"` des Blocktyps), das die Regel in seinen Meldungen nennt.

`check`, `quickFixes` und `apply` müssen **rein** sein: Gleiche Eingabe ergibt gleiche Ausgabe, sie lesen nur ihre Argumente und behalten keinen Zustand zwischen Aufrufen. Sie laufen im Browser wie auf dem Server und dürfen deshalb keinen Servercode importieren, keine Ein- und Ausgaben machen und die Uhr nicht lesen. `ctx` enthält das Protokoll (`id`, `date`, `status`), seine Sitzungsart (`id`, `shortName`), Sprache und Zeitzone und einen Schnappschuss **deiner eigenen Einstellungen** (globale Werte und die der Sitzungsart). Geheime Einstellungen stehen nie darin.

**Daten vom Server.** Was eine Regel außer dem Text und den Einstellungen braucht, etwa die Namen aus einer deiner Tabellen, gibt dein Server über den Hook `lint.occurrences`:

```ts
ctx.hooks.collect("lint.occurrences", async ({ protocolId, actor }) => ({
	data: { limit: await limitOf(protocolId) },
}));
```

Deine Regeln und Schnellkorrekturen lesen sie als `ctx.data["acme:budget"]`. Die Regeln anderer Plugins können das auch, sie finden deine Daten unter deiner ID. Den Typ gibst du allen in deiner `types.ts`:

```ts
declare module "@tingbok/plugin-sdk" {
	interface PluginLintData {
		"acme:budget": { limit: number };
	}
}
```

- Die Daten gehen an den Browser aller, die das Protokoll bearbeiten. Gib nur, was `actor` sehen darf, und nur einfaches JSON; andere Daten werden weggelassen und protokolliert.
- Ein Plugin, das ausgeschaltet ist oder dessen Handler gescheitert ist, hat keinen Eintrag. Eine Regel rechnet also immer mit `undefined`.
- Mit `namespace` und `occurrences` neben `data` nennst du auch die IDs, die du kennst, für die Regeln des Kerns über unbekannte und wieder geöffnete Einträge.
- Die Regeln des Kerns über Anträge lesen die Daten des Plugins, dem der Block `motion` gehört, als `MotionLintData`. Die Regeln über Zuständige gelten, sobald ein Plugin auf `lint.directory` mit den Personen antwortet, die es kennt.

Macht eine Regel etwas falsch, verwirft der Host ihre Meldungen für diesen Lauf und meldet `core/lint-crashed` mit deinem Plugin und der Regel. Das geschieht, wenn die Regel einen Fehler wirft, etwas anderes als eine Liste zurückgibt, eine nicht erklärte Regel oder Instanz nennt oder Positionen außerhalb des Textes angibt. Eine Korrektur, die einen Fehler wirft, gilt als nicht angeboten.

**Schnellkorrekturen.** Der Host wendet eine gewählte Korrektur als eine strukturierte Änderung im Namen der Person an. Er liest den aktuellen Text neu ein, findet die Meldung über ihre Regel und den Text an ihrer Stelle, ruft `quickFixes` dafür noch einmal auf und schreibt das Ergebnis. Ist die Meldung verschwunden oder wirft `apply` einen Fehler, ändert sich nichts. `ctx` ist ein `QuickFixContext`: der Kontext der Regel, dazu das Verzeichnis, die Anwesenden, frühere Vorkommen und Anhänge des Protokolls, der Wortschatz, den das Protokoll kennt (Schlüssel, Datumsfelder, Status, Kennzeichen, Blocknamen und -arten), `now()` und der Zeitpunkt des ersten Entwurfs. Die Uhr gibt dir der Host; eine Korrektur liest sie nie selbst. Das `label` ist ein Verweis auf einen Text, `{ key, inputs }`, den der Host in der Sprache der lesenden Person zeigt.

`apply` ändert den Baum, den es bekommt, oder gibt einen eigenen zurück. Der Host stellt fest, was anders ist, und schreibt nur das; alles andere behält seinen genauen Text. In einem Block änderst du die Felder in `node.frontMatter.data`; das YAML folgt und behält seine Kommentare und die Reihenfolge seiner Schlüssel.

Ignoriert werden deine Meldungen wie die des Kerns, mit den Formen der Syntax: ein Kommentar am Ende der Zeile (`<!-- lint-ignore acme:style/phrase:asap reason="…" -->`), ein Attribut an einer Überschrift oder einem Listenpunkt oder der Schlüssel `lint-ignore` in den Angaben des Blocks. Inhalte aus Rohtext erreicht nur der Schlüssel des Blocks.

Das Testkit prüft diese Regeln mit dem Dokumentkern des Hosts: `conformanceChecks({ …, syntax })` nimmt ein `SyntaxHarness` (Prüfen, Einlesen, Schreiben, die Beispiele und den Kontext), das der Host bereitstellt. Es lässt durchfallen: eine Regel außerhalb des Namensraums, eine Regel ohne `check` oder `lintBody`, eine Regel, deren Prüfung nicht rein ist, eine Meldung, die keine Form der Ignorierung erreicht, eine kritische Meldung, bei der eine Ignorierung wirkt, und eine Schnellkorrektur, die ihre Meldung nicht beseitigt.

**Prüfung der Vertraulichkeit.** `conformanceChecks` ruft die öffentlichen Zugänge des Plugins auch ohne Anmeldung auf: seine Routen mit `auth: "public"` und seine Routen und Aktionen, die nur `core:protocol.read` verlangen. Der Host liefert über `ctx.protocols` ein Protokoll, dessen interner Teil eine Markierung enthält (die interne Fassung geht nur an die Systemebene), und die Prüfung schlägt fehl, wenn ein Handler die Markierung zurückgibt. Ein Plugin, das in `ctx.asSystem` liest, muss für seinen Aufrufer filtern. `createTestHost({ protocols })` gibt deinen eigenen Tests denselben Zugang, und `host.surfaces(id)` listet die angemeldeten Aktionen und Routen eines Plugins. `protocolAccess: { internal: ["u1"], edit: ["u2"] }` nennt die Konten, die interne Teile lesen, und die, die bearbeiten, anlegen, veröffentlichen und so weiter. Was dein Plugin schreibt, bleibt für den Test erhalten: Überschriften und Blöcke werden dabei Zeile für Zeile gesucht, es wird also weniger erkannt als in der App, und `publish` ändert nur den Status, ohne Prüfungen und PDFs. `host.as(actor, fn)` führt einen Aufruf für jemanden aus, etwa einen Export; ohne das läuft ein Aufruf als System.

## Beispiel-Plugins

In `tests/fixtures/plugins/` des Hosts liegen Beispiel-Plugins, die seine Tests benutzen. Sie gehören nicht zum SDK; lies sie als Beispiele für Manifest, Server, Client und Textdateien:

- `example-hello`: eine Aktion mit Berechtigung, eine Route, eine Einstellung, eine Seite und ein Bestätigungsdialog;
- `example-lib-v1` und `example-lib-v2`: ein Plugin in zwei Versionen mit verschiedenen Exporten;
- `example-consumer`: liest ein anderes Plugin über dessen Exporte, mit einer optionalen Abhängigkeit;
- `example-lang-fr` und `example-ja-only`: Übersetzungen der Texte eines anderen Plugins und ein Plugin mit nur einer Sprache;
- `example-surface`: jeder Erweiterungspunkt einmal, so klein wie möglich;
- `roadmap-import`, `roadmap-chat`, `roadmap-poll` und `roadmap-suggest`: kleine Fassungen ganzer Plugins, nur mit dem Paket des SDK geschrieben: ein Import von Dateien, ein signierter Webhook, eine Abstimmung auf Grundlage eines anderen Plugins und Vorschläge im Editor.
