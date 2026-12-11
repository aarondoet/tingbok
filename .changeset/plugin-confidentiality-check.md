---
"tingbok": minor
---

Added a confidentiality check to the plugin test kit: it runs a plugin's public routes and public-read actions against a protocol with an internal part and fails the plugin if it returns internal text to a public reader.
