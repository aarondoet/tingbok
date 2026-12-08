---
"tingbok": minor
---

Added an update check for plugins that are built into the image from a git repository. Once a day the running instance compares each pinned plugin with the newest release of its repository, and the plugin administration page shows whether a newer release exists, with its date. Nothing is installed or changed by the check: to upgrade, change the pinned version in the Dockerfile and rebuild.

New optional setting: `PLUGIN_UPDATE_CHECK=1` turns the check on; it is off by default, so nothing is checked and no notice is shown. The image builder also gains `tingbok-build outdated --plugin <spec>…`, which prints the same comparison for the command line and exits with 1 when a newer release exists.
