---
"tingbok": minor
---

Added a check of mail templates when they are saved. A subject or body that cannot be filled in, for example because a tag is not closed, is now refused in the mail settings of a meeting type, with the reason at the field, and in the rules that send invitations and agenda-lock notices. Before, such a template was saved, and its mails failed later.

Upgrade: open the rules that send invitations or agenda-lock notices and use the preview in English and German. A rule that already has such a template, even in only one language, no longer runs until the template is corrected; the server log names the rule.
