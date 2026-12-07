---
"tingbok": minor
---

Added a plugin admin page. Administrators see every plugin with its status, the reasons it cannot run, its warnings and suggestions, and the plugins it needs or is used by. They can enable or disable a plugin: the change applies to every running instance without a restart, and an open page shows it after its next navigation. Enabling a plugin also starts the plugins it needs, and disabling it stops the plugins that need it; both are listed. Removing the data of a disabled plugin deletes its tables and its saved settings, after the administrator types the plugin's ID to confirm. Enabling, disabling and removing data are recorded in the audit log. Administrators can also change the global settings of a plugin that has them, on the same page; the form needs JavaScript. On a new database, the built-in plugins are enabled once, in the order the build lists them; after that the administrator decides.
