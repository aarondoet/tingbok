# ADR 0045: Plugin distribution: git references, npm packages and local folders

- Status: accepted
- Date: 2026-12-07
- Amended by: ADR 0076 (release tags of a plugin in a subfolder)

## Context

Operators add third-party plugins by building their own image, so nothing is installed at run time and no tracked file of a release is edited. The build needs a source for each plugin. The plugin SDK is not published to a package registry (ADR 0043), so npm alone cannot carry a plugin that depends on the SDK. Developers also need to run a plugin from a folder beside the host, without a release or a registry.

The owner answered the open questions on plugin distribution on 2026-12-07.

## Decision

- **Specifiers.** A plugin is named by one of three specifiers:
  - `github.com/<owner>/<repo>[/<subdir>][@<ref>]`, the GitHub shorthand. A subdirectory lets one repository hold several plugins.
  - `https://<host>/<path>[:<subdir>][@<ref>]`, any HTTPS git URL. A colon after the repository path names a subdirectory, so a group path such as `org/group/repo` needs no syntax of its own. It takes a ref, and it refuses credentials in the URL.
  - `npm:<package>[@<range>]`, a package from a registry.
  - `path:<folder>`, a local folder. It takes no version and is accepted both in `plugins.local.ts` and by the image builder. The builder reports a folder as not reproducible.
- **Refs.** An omitted ref or `latest` is the newest release tag `vX.Y.Z` (of the plugin's subfolder first, see ADR 0076). Pre-release tags are skipped. A full commit SHA is immutable and taken as it is. Any other name is a tag, or failing that a branch. A branch is reported as not reproducible.
- **Resolution.** Refs are read with `git ls-remote --tags --heads`. Nothing is cloned to resolve a ref. An annotated tag resolves to the commit it points to.
- **Checks.** A plugin passes only if its namespace is not `builtin`, its manifest version equals its tag without the `v`, its `apiVersion` range is satisfied by the release SDK, it has a committed `package-lock.json` (an `npm:` package publishes an `npm-shrinkwrap.json` instead, because npm never publishes the former), and it has no runtime dependency that cannot be bundled. Each failure names the plugin and the reason.
- **No `file:` specifier.** The owner chose `path:` for local folders in both places, so there is one specifier for them.

## Consequences

- The parser and the ref resolver are in `src/lib/plugin-runtime/sources.ts`. The git invocation is injectable, so tests run against a local repository.
- The unbundleable-dependency list is a code constant. Adding a package to it is a change to the dependency policy.
- The image builder (`tingbok-build`) and the `plugins.local.ts` loader are not part of this decision's first step. They use these functions when they are built.
- A plugin installed from a branch or from `path:` is reported as not reproducible. The Dockerfile is the lock only when every plugin is pinned to a tag or a commit.
