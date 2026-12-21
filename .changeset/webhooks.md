---
"tingbok": minor
---

Added webhooks. Administrators add endpoints with an HTTPS address and the events they receive (protocols created, status changed, published, unpublished and deleted, agendas locked, attachments added and plugins enabled, plus the events of enabled plugins). Each request is signed with the endpoint's secret, and the secret is shown once. A new endpoint starts on, so it sends as soon as it is saved; untick its switch to add it paused. The REST API documentation explains to receivers how to verify, answer and deduplicate requests. Failed deliveries are retried up to eight more times, appear in a delivery log with the receiver's last answer, and can be sent again. Private addresses are refused unless the instance allows them with `WEBHOOK_ALLOW_PRIVATE=*`.
