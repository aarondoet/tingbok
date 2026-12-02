# ADR 0016: Node.js 26 and npm

- Status: accepted
- Date: 2026-12-02

## Context

The project needs one runtime and one package manager for development, CI and the image.

## Decision

Node.js 26 (pinned in `.node-version` and `engines`) with npm: workspaces for the packages (`packages/*`, `tools/*`), `package-lock.json` committed, `npm ci` in CI and in the image.

## Consequences

- Native `Temporal` and `Intl.DurationFormat` are available on the server.
- TypeScript files run directly in Node for tooling scripts.
- Other package managers are not supported; the lockfile is npm's.
