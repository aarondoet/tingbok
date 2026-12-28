---
"tingbok": minor
---

Added programs that come with a plugin: a plugin can name a program it needs, such as a converter, and `tingbok-build` downloads it, checks it and puts it into your image with the plugin. The build then needs access to the address the plugin names. Behind a proxy, set `HTTPS_PROXY`. Images without such a plugin stay as they are.

For plugin authors: `tingbokPlugin.binaries` in package.json and `ctx.binaries.path`; `ctx.protocols.getBySlug`; `ctx.protocols.exportHtml`, the page a PDF is printed from; the language of the request (`locale`) in routes, and as an option of `exportPdf` and `exportHtml`; and the slot `protocol.downloads` for links beside the PDF.
