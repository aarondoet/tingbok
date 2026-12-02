# Dependencies

- **Everything the production bundle imports is a `devDependency`**, because Vite bundles it. A package goes into `dependencies` only if it cannot be bundled: native addons, packages that locate their own binaries or data files at runtime (`playwright-core`), or unbundleable dynamic loading.
- Every entry in `dependencies` has a one-line reason in `docs/dependencies.md`. The image installs only those (`npm ci --omit=dev`), and the image smoke test proves the bundle needs nothing else.
- Pins: exact versions for release candidates; everything else through `package-lock.json`. Changing a pinned version or adding a dependency that replaces an existing choice is a decision to ask about (see `ask-first.md`).
- Prefer maintained libraries; never fork or monkey-patch one. Small in-repo extensions or replacements are listed in `docs/dependencies.md` with their reason.
- Banned packages: `moment`, `dayjs`, `tailwind-merge`, cron schedulers and in-memory rate limiters.
