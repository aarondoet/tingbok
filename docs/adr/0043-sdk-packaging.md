# ADR 0043: Packaging the plugin SDK

- Status: accepted
- Date: 2026-12-07

## Context

The plugin SDK (`@tingbok/plugin-sdk`) is not published to a package registry in v1. Its tarball is attached to every GitHub Release, and an external plugin installs it like any package. The tarball needs compiled JavaScript, declaration files and the `.svelte` component sources that the host's Svelte compiler compiles. Inside the workspace, the SDK is consumed as TypeScript source, and every tool that loads the app configuration (Vite, `svelte-kit sync`, Vitest) must work without a prior build.

Two alternatives were tried and rejected. An export condition that selects `src/` for the workspace does not work: Vite resolves the SDK's exports for the configuration file with the default conditions and fails when `dist/` is missing, and a Node condition flag does not change that. A map that points into `dist/` for everyone makes every check depend on a fresh build.

## Decision

- **Build tool:** `@sveltejs/package` (the Svelte project's library packager, a development dependency). It writes `dist/` with JavaScript, declaration files and the `.svelte` sources. Declarations are generated with TypeScript 6 through a tsconfig in the SDK folder that extends the root one and sets `rewriteRelativeImportExtensions`, which the root tsconfig does not set because the application's own `#lib` imports would then fail to type-check.
- **Finishing the build:** `scripts/finish-dist.ts` removes the compiled tests and the `*.example.svelte` components (decided in P1-4), rewrites the relative `.ts` specifiers of the declaration files to `.js`, writes the `bin` wrapper, and writes `dist/package.json`.
- **The published manifest is generated.** Its exports point into `dist/`, with the `types`, `svelte` and `default` conditions. Its `files` whitelist covers only the JavaScript, declarations, CSS and `.svelte` files. The identity, the peers and the `bin` entry come from the workspace manifest. The workspace manifest keeps its exports pointing at `src/`, so nothing needs a build inside the workspace.
- **Packing:** `npm run pack` builds, then packs `dist/` with `npm pack ./dist`. The workspace's own `prepack` refuses to run, so packing the workspace folder cannot produce a broken tarball.
- **TypeScript:** `typescript` is an optional peer dependency, declared the way `vite` is. Only the `./tooling` entry imports it at run time, so the other entries work without it.

## Consequences

- The CI job `sdk:pack-smoke` installs the tarball into a scratch plugin outside the workspace and checks every export.
- `dist/` is ignored by git and is never edited by hand.
- A new export needs an entry in the workspace manifest only; the generated manifest follows.
