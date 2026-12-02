# ADR 0002: Custom server entry and the WebSocket upgrade

- Status: accepted
- Date: 2026-12-02

## Context

The app needs a WebSocket endpoint (`/collab`) on the same port as the SvelteKit app. Neither SvelteKit 3 nor adapter-node 6 supports WebSockets, so a custom Node entry (`server/index.ts`) wraps adapter-node's `handler` with a `node:http` server and handles the `upgrade` event. The entry must be bundled for production, because only unbundleable packages are installed in the image.

The collaboration server needs the same modules as the rest of the server: the database pool, the plugin registry, the bus, the configuration. If `server/index.ts` imported them from `src/lib`, a bundler would include a **second copy** of those modules next to the copy inside SvelteKit's server bundle. The result would be two pools, two registries and two bus connections in one process. A Vite SSR build of the entry and a separate Rolldown step were both tried. Both produce a working bundle, and both have this duplication problem.

## Decision

- **The collaboration code lives inside SvelteKit's server bundle.** `src/lib/server/collab/` exports an upgrade function. `src/hooks.server.ts` registers it in `init()` on `globalThis[Symbol.for("tingbok.upgrade")]`.
- **`server/index.ts` stays trivial.** It imports `handler` from adapter-node's output, creates the `node:http` server, and on `upgrade` calls the registered function, destroying the socket if the function declines the request. It imports nothing from `src/lib`. adapter-node runs `server.init()` when `handler.js` is loaded, so the function is registered before the server listens.
- **The entry is bundled by a second Vite SSR build** (`vite build -c vite.server.config.ts`, with `build.ssr = "server/index.ts"`). `handler.js` stays external, and `output.paths` maps the import to `./handler.js` next to the output. No extra bundler is added to the toolchain. The spike's bundle was 0.45 kB.
- **In development**, a Vite plugin listens to the dev server's `upgrade` event, handles only `/collab` (Vite's HMR socket is left alone), and loads the same module through `server.environments.ssr.runner.import(...)`. That is the module runner SvelteKit's dev SSR uses, so HTTP and WebSocket share one module instance. This works even when the WebSocket connects before the first page request.

## Consequences

- One module instance per process, verified in production and in dev by a module-level id that HTTP responses and WebSocket greetings both reported.
- The registration on a global symbol is the only coupling between the entry and the app. A test covers that the symbol is set after `init()`.
- Anything the entry needs from the app goes through that registered function (or another registered function), never through a direct import.
