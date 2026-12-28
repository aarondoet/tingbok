---
title: Installing plugins
order: 60
audience: admin
---

# Installing plugins

Third-party plugins are compiled into an image of your own. Nothing is installed while the app runs.

> **Trust:** installing a plugin means trusting its code. Its server code runs inside the app's process with the app's privileges. The plugin's database role limits what its data access can reach, not what its code can do. Install only plugins you trust, and pin them, so that the code you reviewed is the code that runs. Dependencies are installed with `npm ci --ignore-scripts`, which runs no install scripts.

## Build and run

You need Docker with Compose v2.

1. Copy [`Dockerfile`](../examples/plugin-build/Dockerfile) and [`docker-compose.yml`](../examples/plugin-build/docker-compose.yml) into a folder of your own, ideally a git repository. The compose file runs the app and PostgreSQL 19.

2. In the `Dockerfile`, set `TINGBOK_VERSION` to the release you run and list your plugins. The `acme` names are placeholders:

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

   The builder image and the app image must have the same version.

3. Create the secrets and name your sign-in provider (see "Configuration" in the [README](../../README.md#configuration)):

   ```sh
   mkdir -p secrets
   openssl rand -base64 24 > secrets/db_password
   openssl rand -base64 32 > secrets/settings_encryption_key
   printf %s '<client secret>' > secrets/oidc_client_secret
   export OIDC_ISSUER=https://sso.example.org/realms/main OIDC_CLIENT_ID=tingbok
   export OIDC_ADMIN_GROUP=tingbok-admins
   ```

4. Build and start:

   ```sh
   docker compose build
   docker compose up -d
   ```

The build log prints the tag and commit each plugin resolved to. A plugin that fails a check stops the build, which names the plugin and the reason: an invalid manifest, the namespace `builtin`, a tag that differs from the manifest's `version`, an `apiVersion` the release's SDK does not satisfy, a missing `package-lock.json` (`npm-shrinkwrap.json` for an npm package), or a runtime dependency that cannot be bundled.

Some plugins bring a program of their own, such as a converter. The builder downloads it from the address the plugin names and checks its digest, so the build needs access to that address. If you build behind a proxy, pass Docker's usual build arguments (`HTTPS_PROXY`).

For an existing deployment, keep your own compose file and replace the app's `image:` with `build: .` (the folder with the `Dockerfile`).

## Naming and pinning plugins

| Form | Meaning |
| --- | --- |
| `github.com/<owner>/<repo>[/<subdir>][@<ref>]` | A GitHub repository; `<subdir>` when it holds several plugins. |
| `https://<host>/<path>[:<subdir>][@<ref>]` | Any other git repository over HTTPS. |
| `npm:<package>[@<range>]` | A package from the npm registry that publishes `npm-shrinkwrap.json`. |

`<ref>` can be:

- a release tag such as `v1.2.0` (recommended). For a plugin in a subfolder this is the subfolder's own tag when it exists, such as `budget/v1.2.0` for `github.com/acme/plugins/budget@v1.2.0`, and otherwise the repository's;
- a full commit SHA, which never changes;
- a branch, which the build log reports as not reproducible;
- nothing, or `latest`: the plugin's newest release tag at the time of the build.

The `Dockerfile` is your lock file: with every plugin pinned to a tag or commit (and npm packages to an exact version), it builds the same plugin code again.

## Official plugins

The Tingbok project maintains some plugins that not every installation needs. They have ids starting with `tingbok:` and live in the folder [`plugins/`](https://github.com/aarondoet/tingbok/tree/master/plugins) of the Tingbok repository. The app image does not contain them. You add, enable and upgrade them like any other plugin; the examples use a plugin named `feeds`.

- **Add:** name its folder and a version in the `Dockerfile`, then build and start as above.

  ```Dockerfile
  RUN tingbok-build \
          --plugin github.com/aarondoet/tingbok/plugins/feeds@v1.2.0
  ```

- **Enable:** an admin enables it on the plugin administration page, see [Enabling a plugin](#enabling-a-plugin).
- **Upgrade:** raise the version in the `Dockerfile` and rebuild, see [Updates](#updates).

Each official plugin has a version of its own, independent of the app's: `v1.2.0` above is the version of the plugin, released under the tag `plugins/feeds/v1.2.0`. The [releases page](https://github.com/aarondoet/tingbok/releases) lists the plugins' releases with their notes beside those of the app.

The name `tingbok:` proves nothing: any plugin can use it. An official plugin is one you install from `github.com/aarondoet/tingbok`.

## Private repositories

Private **GitHub** repositories need a token with read access, passed as a BuildKit secret named `github_token`. It is never written to an image layer or the build log.

Add the mount to the `RUN` line of the `Dockerfile`:

```Dockerfile
RUN --mount=type=secret,id=github_token tingbok-build \
        --plugin github.com/acme/private-plugin@v1.0.0
```

Put the token in `secrets/github_token`, and in `docker-compose.yml` replace `build: .` with the first block and add the entry under `secrets:`:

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

## Enabling a plugin

A plugin you add starts disabled, on a new installation as on an existing one. An admin enables it on the plugin administration page, `<PUBLIC_URL>/admin/plugins`, which also shows why a plugin cannot run, such as a missing dependency. The choice is stored in the database, so it survives rebuilds and upgrades. Another plugin can object to a change and gives its reason; if it objects to disabling a plugin, **Disable anyway** does it regardless.

The plugins that come with Tingbok are different: a new installation enables them at its first start. One that a later release adds starts disabled.

## Updates

Nothing updates itself. To upgrade a plugin or the app, edit the `Dockerfile` (a plugin's ref, `TINGBOK_VERSION`), then:

```sh
docker compose build
docker compose up -d
```

A plugin without a ref only moves when its layer is rebuilt; `docker compose build --no-cache` forces that. Read the app's release notes before you move `TINGBOK_VERSION`: a plugin must support the new release's SDK, or the build stops and names it.

**Is there something newer?** Run the builder of your version with the specifiers of your build:

```sh
docker run --rm ghcr.io/aarondoet/tingbok:<version>-builder tingbok-build outdated \
  --plugin github.com/acme/tingbok-budget@v1.2.0
```

It prints each pin with the newest release and its date, and exits with 0 when every checked plugin is current, 1 when a newer release exists, and 2 on an error, such as an unreachable repository. Branch pins and npm packages are not checked. For private GitHub repositories, mount the token and name it: `-v "$PWD/secrets/github_token:/run/secrets/github_token:ro"`.

**In the app:** with `PLUGIN_UPDATE_CHECK=1` in the app's environment (default off), the instance checks the pinned git plugins once a day and shows the results on the plugin administration page. The check needs network access to the repositories and installs nothing.

## Removing a plugin

A disabled plugin keeps its data. To delete it, do so **while the plugin is still in the image**: on the plugin administration page, disable the plugin and choose *Remove data*. Then remove its line from the `Dockerfile` and rebuild.

## Database

Each enabled plugin gets its own schema and database login, which the migrating login creates: it needs `CREATEROLE` (the compose file's database user has it). Each plugin also opens its own connections, up to `PLUGIN_DB_POOL_MAX` (default 2) per instance; see [Running multiple instances](multiple-instances.md).

## Before the first release

Until the first release, the images are not on `ghcr.io`. Build them under the same names from a checkout of Tingbok:

```sh
git clone https://github.com/aarondoet/tingbok.git && cd tingbok
docker build --target builder -t ghcr.io/aarondoet/tingbok:0.0.0-builder .
docker build -t ghcr.io/aarondoet/tingbok:0.0.0 .
```

Then set `ARG TINGBOK_VERSION=0.0.0` in your `Dockerfile` and follow [Build and run](#build-and-run). A plugin must be buildable on its own: its SDK dependency has to be something `npm ci` can fetch inside the builder, which a `file:` path outside the plugin's repository is not.
