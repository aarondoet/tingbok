---
"tingbok": minor
---

Added mail templates for every language of the instance, for published protocols, invitations and agenda-lock notices. Stored English and German templates stay as they are.

Added a choice of what sends the mail, once a plugin offers a way besides the SMTP server. Mail never falls back to the SMTP server by itself. The delivery log now names the plugin that sent a mail and who got a copy.

Changed who can preview and test the mails of a rule: everyone who manages the meeting type. The buttons no longer appear for actions of plugins that cannot answer them.

Fixed the settings of a rule keeping the texts of the action chosen before, and plugin settings that could not be saved while an optional value in a list was blank.

For plugin authors: `builtin:mail` takes transports and kinds of recipients from other plugins, and copies, an answer address and files can be changed before a mail is queued. Settings can hold a value per language, `ctx.languages()` lists the languages, rule actions declare their preview and test, and a plugin's own control also works in the rules.
