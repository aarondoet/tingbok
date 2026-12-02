# ADR 0015: Dependencies are devDependencies by default

- Status: accepted
- Date: 2026-12-02

## Context

Vite bundles whatever the server and client import. Installing those packages again in the production image would make it larger and slower to build, and would hide whether the bundle is actually self-contained.

## Decision

Every package the production bundle imports is a `devDependency`. `dependencies` is reserved for packages that cannot be bundled: native addons, packages that locate their own binaries or data files at runtime, and unbundleable dynamic loading. Each one has a one-line reason in `docs/dependencies.md`. The image installs only these (`npm ci --omit=dev`).

## Consequences

- Small runtime images and a clear list of what the runtime really needs.
- CI proves the rule: it builds, installs with `--omit=dev` into a clean directory, boots and runs the smoke tests.
- Known runtime dependencies: `playwright-core` (PDF) and `@opentelemetry/api` (kept external by SvelteKit and imported by the job queue).
