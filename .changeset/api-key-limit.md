---
"tingbok": minor
---

Added a request limit for API keys: each key may make 120 requests a minute, counted across all instances. A request over the limit is answered with 429 Too Many Requests and a Retry-After header, and other keys are not affected.
