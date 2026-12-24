---
"tingbok": minor
---

Added release tags per plugin for git repositories that hold several plugins. A plugin in a subfolder can be released as `<subfolder>/vX.Y.Z`, independently of the others: `--plugin github.com/acme/plugins/budget@v1.2.0` takes the tag `budget/v1.2.0` when it exists, otherwise the repository's tag `v1.2.0`. A plugin without a ref follows its own newest release, and the update check compares it with its own releases. The builder also installs such a plugin from its own lockfile when the repository is an npm workspace.
