---
"tingbok": minor
---

Added a REST API under `/api/v1`. It lists the meeting types and the protocols you may read, shows a protocol's details, its history and who wrote each part of its text, and returns a protocol's text as Markdown (the public version by default, or `?version=internal` with the right permission). Use an API key in the `Authorization: Bearer` header, or a signed-in session. The API is documented at `/docs/api`, and its OpenAPI 3.1 description is at `/api/v1/openapi.json`. Anonymous visitors may make 60 requests a minute from one address.
