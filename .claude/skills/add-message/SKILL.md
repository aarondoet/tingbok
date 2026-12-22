---
name: add-message
description: Add or change user-facing text as MessageFormat 2 messages in English and German and use it from code or Svelte markup.
---

# Add a message

Read `.claude/rules/i18n.md` first.

1. **Pick the file:** core text in the topic file of its area in `messages/en/` and `messages/de/` (`audit.json`, `webhooks.json`, …; create a new topic file when none fits, with the same name in both locales); a plugin's own text in its `messages/` (`<locale>.json`, or the topic files in `messages/<locale>/` when the plugin has them); a translation of someone else's message in `translations/<locale>.json` (or `translations/<locale>/…`) under the full global key. Add new keys at the end of the file.
2. **Name the key** after where it appears and what it says: `protocol_list_empty`, `confirm_delete_protocol_title`. Snake case, no prefix for core (plugins get theirs automatically).
3. **Write MessageFormat 2** in both locales:

   ```json
   {
   	"protocol_list_count": ".input {$count :integer}\n.match $count\none {{One protocol}}\n* {{{$count} protocols}}",
   	"protocol_due": ".input {$at :datetime dateStyle=medium timeStyle=short}\n{{Due {$at}}}",
   	"confirm_delete_protocol_title": { "message": "Delete {$title}?", "description": "Title of the confirmation dialog" }
   }
   ```

   `:date` takes `style` (`short`, `medium`, `long`, `full`) or the field options `weekday`, `year`, `month` and `day` (`{$d :date month=long year=numeric}`); `:time` takes `style`; `:datetime` takes any `Intl.DateTimeFormat` options.

   Every locale must use the same inputs with the same annotations and the same markup tags. Markup like `{#link href=$url}…{/link}` must be balanced.
4. **Use it:** `import { m } from "#lib/i18n/generated/messages.js"`, then `m.protocol_list_count({ count })` in code and markup. Never call a message at module level (lint rule `tingbok/no-module-level-messages`); pass the reference (`label: m.save`) instead. Render markup messages with `Message` (`@tingbok/plugin-sdk/i18n`, `packages/plugin-sdk/src/i18n/Message.svelte`), one snippet per tag. Never concatenate translated fragments; one message per sentence.
5. Run `npm run i18n:gen` (the dev server does it automatically) and `npm run i18n:check`, then `npm run verify`.
