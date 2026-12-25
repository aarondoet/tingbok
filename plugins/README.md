# Official plugins

Each folder here is one official plugin of Tingbok, with the id `tingbok:<folder>`. None is part of the default build or image. An operator adds a plugin to an image of their own, exactly like a third-party plugin: see [Installing plugins](../docs/en/installing-plugins.md#official-plugins).

The namespace `tingbok:` is only a convention. The app and the image builder have no special case for it, and they do not reserve it: what you install is decided by the repository you name.

## Working on a plugin

Create one as the `add-plugin` skill describes. "Official plugins" in [CONTRIBUTE.md](../CONTRIBUTE.md#official-plugins) has the rules, the commands and the release flow.
