---
"tingbok": minor
---

Changed PDF exports to set their text in Liberation Sans, a font that ships with the app and is embedded in every PDF, so they look the same on every machine. Added `PDF_FONT_FILE`: an administrator who needs other characters, for example Chinese, sets it to a TrueType, OpenType, WOFF or WOFF2 file (at most 32 MiB) and restarts the instance; every PDF made after that uses it. PDFs that are already stored keep their font.
