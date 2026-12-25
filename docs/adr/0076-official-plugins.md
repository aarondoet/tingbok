# ADR 0076: Official plugins and release tags per subfolder

- Status: accepted
- Date: 2026-12-24
- Amends: ADR 0045 (plugin distribution)

## Context

Besides the built-in plugins, the project maintains *official* plugins for specific uses, with ids in the namespace `tingbok:`. The owner had decided that they live in the folder `plugins/` of the app's repository, are not part of the default build, and are treated by the app and the image builder exactly like a third-party plugin. How they are published and versioned was open.

ADR 0045 lets one repository hold several plugins, but knew only one kind of release tag, `vX.Y.Z`, which must equal the plugin's version. In the app's repository `vX.Y.Z` is the app's version. Verified with the image builder: tags such as `plugins/feeds/v0.1.0` and `feeds-v0.1.0` were rejected, an omitted ref picked the app's tag, and only a commit SHA worked. The update check would have compared a plugin with the app's releases. Any repository whose plugins have versions of their own had the same problem.

Also verified: `npm ci` in a folder that is a member of an npm workspace fails without the workspace's root lockfile, even when the folder has a lockfile of its own. With `--workspaces=false` it works.

## Decision

**Tags per subfolder, for every repository.** The releases of a plugin in the subfolder `<subdir>` may be tagged `<subdir>/vX.Y.Z`.

- `github.com/acme/plugins/budget@v1.2.0` takes the tag `budget/v1.2.0` when it exists, otherwise the repository's tag `v1.2.0`. An omitted ref and `latest` take the newest tag of the subfolder, and the repository's newest tag only when the subfolder has none. The update check does the same.
- The manifest's version must equal the version in the tag, as before.
- The builder runs `npm ci --workspaces=false` in the subfolder of a git repository, so the plugin's own lockfile decides.

This is a general rule and not tied to `tingbok:`. The namespace is a convention and is not reserved: which code is built depends on the repository the operator names.

**Official plugins are released from git tags**, for example `plugins/feeds/v1.2.0`. They are not published to a package registry.

**Versions come from changesets.** Each plugin is a private npm workspace `@tingbok/plugin-<name>` with a version of its own. A changeset names the packages it releases. The one Release pull request raises the versions of the app and of the plugins with pending changesets (`package.json`, lockfile and manifest), and writes a `CHANGELOG.md` per plugin. Merging it releases all of them: each new version gets its tag, and each plugin tag gets a GitHub Release that is never marked as the latest. In a pull request, the API check compares the plugin's API with its last release and requires that the pending changesets raise the version far enough. The version itself is never changed by hand.

**The pipeline installs plugins like an operator does.** CI puts the plugins into a scratch git repository with their release tags, builds the app from it with `tingbok-build`, and runs the multi-instance and end-to-end tests on the result. Unit, component and integration tests run separately with a 100% coverage gate of their own. Checks make sure that official plugins import only the public SDK, and that the default build and image contain none of them. A fixture plugin goes through all of this, so the pipeline is tested even without an official plugin.

## Consequences

- An operator installs an official plugin with one line in the `Dockerfile`, without a registry account on either side.
- App and plugins cannot be released separately from the same state of `master`: merging the Release pull request releases everything that is pending.
- Repositories that release all their plugins under plain `vX.Y.Z` tags keep working. Once a subfolder has a tag of its own, an omitted ref no longer follows the repository's tags for that plugin.
- GitHub starts no workflows when more than three tags are pushed at once, so the release jobs push each tag separately.
- The repository's tag ruleset must protect `plugins/*/v*` as well as `v*`.
- The packages the SDK takes from the host are optional peer dependencies of an official plugin. As regular dependencies, npm would install a second copy into the plugin's folder.
