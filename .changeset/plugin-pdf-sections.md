---
"tingbok": minor
---

Added that plugins can add their own sections to the PDF of a protocol.

Upgrade: if you use a PDF template of your own, add `{% for section in sections %}<h2>{{ section.title }}</h2>{{ section.html | raw }}{% endfor %}` where the sections should stand. Without it they are not printed. The built-in template prints them after the agenda.
