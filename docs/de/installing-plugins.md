---
title: Plugins installieren
order: 60
audience: admin
---

# Plugins installieren

Plugins von Dritten werden in ein eigenes Image kompiliert. Während die App läuft, wird nichts installiert.

> **Vertrauen:** Wer ein Plugin installiert, vertraut seinem Code. Sein Servercode läuft im Prozess der App mit deren Rechten. Die Datenbankrolle des Plugins begrenzt, was seine Datenzugriffe erreichen, nicht, was sein Code tun kann. Installiere nur Plugins, denen du vertraust, und lege ihre Version fest, damit der geprüfte Code auch der ist, der läuft. Abhängigkeiten werden mit `npm ci --ignore-scripts` installiert, das keine Installationsskripte ausführt.

## Bauen und starten

Du brauchst Docker mit Compose v2.

1. Kopiere [`Dockerfile`](../examples/plugin-build/Dockerfile) und [`docker-compose.yml`](../examples/plugin-build/docker-compose.yml) in einen eigenen Ordner, am besten ein Git-Repository. Die Compose-Datei startet die App und PostgreSQL 19.

2. Setze im `Dockerfile` `TINGBOK_VERSION` auf die Version, die du betreibst, und führe deine Plugins auf. Die Namen mit `acme` sind Platzhalter:

   ```Dockerfile
   ARG TINGBOK_VERSION=1.4.0
   FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}-builder AS builder
   RUN tingbok-build \
           --plugin github.com/acme/tingbok-budget@v1.2.0 \
           --plugin github.com/acme/tingbok-printer/ipp@v0.3.1 \
           --plugin github.com/acme/tingbok-minutes-export

   FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}
   COPY --from=builder /app/build /app/build
   ```

   Builder-Image und App-Image müssen dieselbe Version haben.

3. Lege die Geheimnisse an und nenne deinen Anmeldedienst (siehe „Configuration“ im [README](../../README.md#configuration)):

   ```sh
   mkdir -p secrets
   openssl rand -base64 24 > secrets/db_password
   openssl rand -base64 32 > secrets/settings_encryption_key
   printf %s '<client secret>' > secrets/oidc_client_secret
   export OIDC_ISSUER=https://sso.example.org/realms/main OIDC_CLIENT_ID=tingbok
   export OIDC_ADMIN_GROUP=tingbok-admins
   ```

4. Baue und starte:

   ```sh
   docker compose build
   docker compose up -d
   ```

Das Build-Protokoll nennt zu jedem Plugin den Tag und den Commit, der verwendet wurde. Besteht ein Plugin eine Prüfung nicht, bricht der Build ab und nennt das Plugin und den Grund: ein ungültiges Manifest, der Namensraum `builtin`, ein Tag, der von der `version` im Manifest abweicht, eine `apiVersion`, die das SDK dieser Version nicht erfüllt, eine fehlende `package-lock.json` (bei einem npm-Paket `npm-shrinkwrap.json`) oder eine Laufzeitabhängigkeit, die sich nicht bündeln lässt.

Manche Plugins bringen ein eigenes Programm mit, etwa einen Konverter. Der Builder lädt es von der Adresse, die das Plugin nennt, und prüft seine Prüfsumme; der Build braucht also Zugriff auf diese Adresse. Baust du hinter einem Proxy, übergib die üblichen Build-Argumente von Docker (`HTTPS_PROXY`).

Bei einer vorhandenen Installation behältst du deine eigene Compose-Datei und ersetzt `image:` der App durch `build: .` (den Ordner mit dem `Dockerfile`).

## Plugins benennen und festlegen

| Form | Bedeutung |
| --- | --- |
| `github.com/<owner>/<repo>[/<subdir>][@<ref>]` | Ein GitHub-Repository; `<subdir>`, wenn es mehrere Plugins enthält. |
| `https://<host>/<path>[:<subdir>][@<ref>]` | Ein beliebiges anderes Git-Repository über HTTPS. |
| `npm:<package>[@<range>]` | Ein Paket aus der npm-Registry, das `npm-shrinkwrap.json` veröffentlicht. |

`<ref>` kann sein:

- ein Release-Tag wie `v1.2.0` (empfohlen). Bei einem Plugin in einem Unterordner ist das der eigene Tag des Unterordners, falls es ihn gibt, etwa `budget/v1.2.0` für `github.com/acme/plugins/budget@v1.2.0`, sonst der des Repositorys;
- ein vollständiger Commit-SHA, der sich nie ändert;
- ein Branch, den das Build-Protokoll als nicht reproduzierbar meldet;
- nichts oder `latest`: der neueste Release-Tag des Plugins zum Zeitpunkt des Builds.

Das `Dockerfile` ist deine Lock-Datei: Ist jedes Plugin auf einen Tag oder Commit festgelegt (und npm-Pakete auf eine genaue Version), baut es wieder denselben Plugin-Code.

## Offizielle Plugins

Das Tingbok-Projekt pflegt einige Plugins, die nicht jede Installation braucht. Ihre Ids beginnen mit `tingbok:`, und sie liegen im Ordner [`plugins/`](https://github.com/aarondoet/tingbok/tree/master/plugins) des Tingbok-Repositorys. Im Image der App sind sie nicht enthalten. Du fügst sie hinzu, aktivierst und aktualisierst sie wie jedes andere Plugin; die Beispiele verwenden ein Plugin namens `feeds`.

- **Hinzufügen:** Nenne im `Dockerfile` seinen Ordner und eine Version, dann baue und starte wie oben.

  ```Dockerfile
  RUN tingbok-build \
          --plugin github.com/aarondoet/tingbok/plugins/feeds@v1.2.0
  ```

- **Aktivieren:** Aktiviert wird es auf der Plugin-Seite der Administration, siehe [Ein Plugin aktivieren](#ein-plugin-aktivieren).
- **Aktualisieren:** Erhöhe die Version im `Dockerfile` und baue neu, siehe [Aktualisieren](#aktualisieren).

Jedes offizielle Plugin hat eine eigene Version, unabhängig von der App: `v1.2.0` oben ist die Version des Plugins, veröffentlicht unter dem Tag `plugins/feeds/v1.2.0`. Die [Release-Seite](https://github.com/aarondoet/tingbok/releases) führt die Releases der Plugins mit ihren Hinweisen neben denen der App auf.

Der Name `tingbok:` beweist nichts: Jedes Plugin kann ihn verwenden. Offiziell ist ein Plugin, das du von `github.com/aarondoet/tingbok` installierst.

## Private Repositories

Private **GitHub**-Repositories brauchen ein Token mit Leserecht, übergeben als BuildKit-Geheimnis namens `github_token`. Es landet nie in einer Image-Schicht oder im Build-Protokoll.

Ergänze die Einbindung in der `RUN`-Zeile des `Dockerfile`:

```Dockerfile
RUN --mount=type=secret,id=github_token tingbok-build \
        --plugin github.com/acme/private-plugin@v1.0.0
```

Lege das Token in `secrets/github_token` ab, ersetze in `docker-compose.yml` `build: .` durch den ersten Block und ergänze den Eintrag unter `secrets:`:

```yaml
services:
  app:
    build:
      context: .
      secrets:
        - github_token

secrets:
  github_token:
    file: ./secrets/github_token
```

## Ein Plugin aktivieren

Ein Plugin, das du hinzufügst, ist zunächst deaktiviert, bei einer neuen wie bei einer vorhandenen Installation. Aktiviert wird es auf der Plugin-Seite der Administration, `<PUBLIC_URL>/admin/plugins`. Sie zeigt auch, warum ein Plugin nicht laufen kann, zum Beispiel wegen einer fehlenden Abhängigkeit. Die Wahl steht in der Datenbank und übersteht daher neue Builds und Upgrades. Ein anderes Plugin kann einer Änderung mit einer Begründung widersprechen; widerspricht es dem Deaktivieren eines Plugins, geht das mit **Trotzdem deaktivieren** dennoch.

Bei den mitgelieferten Plugins ist es anders: Eine neue Installation aktiviert sie beim ersten Start. Kommt mit einer späteren Version eines hinzu, ist es zunächst deaktiviert.

## Aktualisieren

Nichts aktualisiert sich von selbst. Um ein Plugin oder die App zu aktualisieren, ändere das `Dockerfile` (den Ref eines Plugins oder `TINGBOK_VERSION`) und dann:

```sh
docker compose build
docker compose up -d
```

Ein Plugin ohne Ref ändert sich nur, wenn seine Schicht neu gebaut wird; `docker compose build --no-cache` erzwingt das. Lies die Versionshinweise der App, bevor du `TINGBOK_VERSION` änderst: Ein Plugin muss das SDK der neuen Version unterstützen, sonst bricht der Build ab und nennt es.

**Gibt es etwas Neueres?** Starte den Builder deiner Version mit den Angaben aus deinem Build:

```sh
docker run --rm ghcr.io/aarondoet/tingbok:<version>-builder tingbok-build outdated \
  --plugin github.com/acme/tingbok-budget@v1.2.0
```

Er zeigt zu jeder Festlegung das neueste Release mit Datum und endet mit 0, wenn jedes geprüfte Plugin aktuell ist, mit 1, wenn es ein neueres Release gibt, und mit 2 bei einem Fehler, etwa einem nicht erreichbaren Repository. Branches und npm-Pakete werden nicht geprüft. Für private GitHub-Repositories binde das Token ein und nenne es: `-v "$PWD/secrets/github_token:/run/secrets/github_token:ro"`.

**In der App:** Mit `PLUGIN_UPDATE_CHECK=1` in der Umgebung der App (standardmäßig aus) prüft die Instanz die festgelegten Git-Plugins einmal am Tag und zeigt das Ergebnis auf der Plugin-Seite. Die Prüfung braucht Netzzugriff auf die Repositories und installiert nichts.

## Ein Plugin entfernen

Ein deaktiviertes Plugin behält seine Daten. Wenn du sie löschen willst, tu das, **solange das Plugin noch im Image ist**: Deaktiviere es auf der Plugin-Seite und wähle *Daten entfernen*. Entferne danach seine Zeile aus dem `Dockerfile` und baue neu.

## Datenbank

Jedes aktivierte Plugin bekommt ein eigenes Schema und eine eigene Datenbankanmeldung. Angelegt werden sie von der Anmeldung, die auch die Migrationen ausführt; sie braucht dafür `CREATEROLE` (der Datenbankbenutzer der Compose-Datei hat es). Jedes Plugin öffnet außerdem eigene Verbindungen, je Instanz bis zu `PLUGIN_DB_POOL_MAX` (standardmäßig 2); siehe [Mehrere Instanzen betreiben](multiple-instances.md).

## Vor dem ersten Release

Bis zum ersten Release liegen die Images nicht auf `ghcr.io`. Baue sie unter denselben Namen aus einem Checkout von Tingbok:

```sh
git clone https://github.com/aarondoet/tingbok.git && cd tingbok
docker build --target builder -t ghcr.io/aarondoet/tingbok:0.0.0-builder .
docker build -t ghcr.io/aarondoet/tingbok:0.0.0 .
```

Setze dann in deinem `Dockerfile` `ARG TINGBOK_VERSION=0.0.0` und folge [Bauen und starten](#bauen-und-starten). Ein Plugin muss sich allein bauen lassen: Seine SDK-Abhängigkeit muss etwas sein, das `npm ci` im Builder holen kann; ein `file:`-Pfad außerhalb des Plugin-Repositorys ist das nicht.
