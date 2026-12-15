---
"tingbok": minor
---

Added webhooks. Administrators add endpoints with an HTTPS address and the events they receive (protocols created, status changed, published, unpublished and deleted, agendas locked, attachments added and plugins enabled, plus the events of enabled plugins). Each request is signed with the endpoint's secret, and the secret is shown once. Failed deliveries are retried up to eight times, appear in a delivery log with the receiver's last answer, and can be sent again. Private addresses are refused unless the instance allows them with `WEBHOOK_ALLOW_PRIVATE=1`.
