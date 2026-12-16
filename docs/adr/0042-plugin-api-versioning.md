# ADR 0042: Plugin API snapshots and the version check

- Status: accepted
- Date: 2026-12-07

## Context

A plugin's `version` describes its public API. Removing or changing any part of that API is a major bump, adding is a minor bump, and a fix is a patch. Other plugins depend on these versions through npm-style ranges, so a change that is not reflected in the version breaks dependents silently. The check must be automatic, and it must not be defeated by the author regenerating a snapshot.

The public API of a plugin is spread over different places:

- the manifest holds the hook points, the syntax contribution and the settings schemas (their keys);
- the server entry's `defineServer({ actions })` declares the actions, but the permission of each action is given when `setup` defines it;
- events are defined at runtime (`ctx.events.define`) and exports are the value `setup` returns, so neither is visible without running `setup`;
- the types of the exports are only visible to the TypeScript checker.

The project already evaluates plugin manifests through Vite's module runner at build time, because they import generated message modules. The runtime registrations (`createRegistrations`) and the server context builder (`buildServerContext`) are plain code that needs no database until a service is used.

## Decision

1. **The snapshot** is `api.snapshot.json` in the plugin's folder, next to its `package.json`. It contains the plugin id and version and the API: the exported members of the server and client entries (with their types), the actions with their permissions, the events, the permissions (their scope and implications), the hook points, the frontmatter keys, the syntax contribution and the settings of each scope. The file is written with sorted keys and tabs, and it is committed.
2. **Generation** runs each server entry's `setup` once against the real registrations and a server context whose services are stubs (no database, no network). Events and the permissions of actions are read from the registrations. Hook registrations are ignored. The exported types come from the TypeScript checker, which reads the return type of `setup` and of the client entry's `setup`; each property of an exports object is one member of the API. A `setup` that throws, or a declared action it does not define, fails the generation.
3. **Comparison** flattens the snapshot into leaves (a path and a value) and compares the new snapshot with the snapshot of the pull request's base commit, read through git. A leaf that is removed or whose value changes requires a major bump; a leaf that is added requires a minor bump; a change of the version alone requires nothing. The head version must be at least the base version bumped by the required level, and it must never decrease. The committed snapshot must equal the generated one, so an author who changes the API must regenerate the file.
4. **Scope:** the `plugin-versions` job checks the built-in plugins listed in `plugins.config.ts`. The test fixtures are exercised by the unit tests of the check, not snapshotted.
5. **Settings and other schemas** are recorded by their type and their nested entries (a settings key with its schema type), so a change of a key's type is a change of the API. A permission's label and description are translatable text and are not recorded.
6. **Routes and jobs** are not part of the snapshot. Routes are an internal contract with external callers that the snapshot does not yet cover; jobs are background work. Both can be added later as leaves without a format change.

## Consequences

- A pull request that changes a built-in's API fails until its version is bumped and its snapshot regenerated. A fix that does not change the API needs no snapshot change.
- The comparison needs the base commit in the job (full history), and the snapshot records the type text of TypeScript 6. Upgrading TypeScript can change type text and therefore needs a regenerated snapshot and a bump of every affected plugin, as the check will report.
- Export type changes that are only textual, for example a changed alias name, count as changes. The check is deliberately strict rather than trying to decide type compatibility.
- Routes are not covered yet. A change to an external route is not detected by this check and must be handled by review until it is added.
- The SDK's `PluginServiceUnavailable` declares its field explicitly instead of as a constructor parameter property, so Node's type stripping can load the runtime that the script uses. The class's public shape is unchanged.
- The generator runs `setup` with stub services. A `setup` that uses a service at definition time, instead of registering something, fails with the stub's error and must be fixed in the plugin, since the host runs the same `setup` at startup.

## Amendment: 0.x plugins (2026-12-15)

Before 1.0 every change to a plugin's API may break its dependents, so a change of any kind to a plugin whose version starts with `0.` requires a minor bump (for example 0.2.0 to 0.3.0). The rule in decision 3 applies after 1.0. The owner decided this for the built-in plugins of the calendar task (P8-2); `checkApiVersion` implements it and its unit tests cover it.

## Amendment: deprecation and the 0.x phase (2026-12-16)

- **0.x may break at any time.** That is the development phase of SemVer, so a 0.x plugin may remove or change anything. The minor bump per change stays, so the version still shows that the API changed. Only a 1.x release (the author's decision to call the API stable) needs the major bump of decision 3.
- **Deprecation (from 1.0).** A member is marked `@deprecated` in the release before it is removed or changed, and the notice says what replaces it. This is a convention enforced with a warning, not a failure: a removal or change of a member that the previous release (1.0.0 or later) did not mark is accepted by `checkApiVersion` with a warning. The major bump is still required.
- **What is recorded.** The snapshot's optional `deprecated` list holds the paths of the exports marked `@deprecated`, in the form `exports.server.<name>` or `exports.client.<name>`. It sits outside `api`, so marking a member needs no bump. A member is read as deprecated from its declaration, also through the variable a returned object property names.
- **Manifest parts.** A hook point or a permission is marked with `deprecated: true` in the manifest, and a settings key with `v.metadata({ deprecated: true })` in its schema. They are listed as `hookPoints.<name>`, `permissions.<id>` and `settings.<scope>.entries.<key>` in the same `deprecated` list, and the flag stays out of `api`, so marking one needs no bump.
- **Not yet covered:** a warning when plugin code uses a deprecated SDK member (the template has no lint setup).
