---
"tingbok": minor
---

Added that plugins can read, add and remove the attachments of protocols, and receive files, forms and signed webhooks from other services, such as Slack commands or Mailgun. When a plugin changes attachments for a user, the user's permissions apply. When it does so by itself, it must declare it, and the plugin page shows it before you enable the plugin. Your limits for the size and type of attachments hold for plugins too.

For plugin authors: `ctx.attachments` replaces `ctx.protocols.listAttachments`. Routes take `body: "raw"` or `"form"` with `maxBytes`, name the protocol or meeting type of their permission with `resource`, and get the URL's `query`. `ctx.storage` can stream (`read`) and `list` files.
