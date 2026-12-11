import { m } from "#lib/i18n/generated/messages.js";

/** The translated name of a protocol status. */
export function statusLabel(status: string): string {
	switch (status) {
		case "planned":
			return m.protocols_status_planned();
		case "in-progress":
			return m.protocols_status_in_progress();
		case "draft":
			return m.protocols_status_draft();
		case "publishing":
			return m.protocols_status_publishing();
		default:
			return m.protocols_status_published();
	}
}
