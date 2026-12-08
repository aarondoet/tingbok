---
"tingbok": minor
---

Added the builder image `ghcr.io/aarondoet/tingbok:<version>-builder`, which compiles third-party plugins into your own image. Its `tingbok-build --plugin <spec>` fetches each plugin from a git repository (`github.com/<owner>/<repo>[/<subdir>][@<ref>]`, or any HTTPS git URL) or from npm (`npm:<package>[@<range>]`), checks it and builds the app with it. Pin each plugin to a release tag or a commit; without a ref the newest release tag is used. A plugin that fails a check stops the build with its name and the reason.

Upgrade: to add plugins, copy the example `Dockerfile` from the plugin documentation next to your compose file, list your plugins in it and run `docker compose build`. Installing a plugin means trusting its code: it runs inside the app with the app's privileges, so only install plugins you trust. A private GitHub repository needs a token passed as the BuildKit secret `github_token`.
