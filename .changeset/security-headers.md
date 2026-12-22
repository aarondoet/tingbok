---
"tingbok": minor
---

Added a Content-Security-Policy to every page. Scripts run only when the server gives them a nonce, so injected script does not run. Every response also carries `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` (camera, geolocation, microphone, payment and USB are off) and `X-Frame-Options: DENY`. On an instance served over HTTPS, responses carry `Strict-Transport-Security` for one year.

Changed: no other site can frame a page of Tingbok any more, so an embed of Tingbok in another site stops showing. SVG template assets are sanitised like search-engine images: an SVG with scripts, event attributes or links to other sites is refused when it is uploaded.

Changed: printers on private network addresses are refused unless the instance allows them, the same way as calendar servers and webhooks. Upgrade: if a printer is on your local network, set `PRINTER_ALLOW_PRIVATE` to its host before you upgrade, for example `PRINTER_ALLOW_PRIVATE=http://printer1` for an `ipp://` address (plain HTTP) or `PRINTER_ALLOW_PRIVATE=printer1` for an `ipps://` address. Until then its test connection reports the printer as unreachable.
