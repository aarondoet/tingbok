/*
 * What the status region shows for a room's state (P5-10). The visible text follows every change of
 * the state, including the saving of each edit; the spoken text (the live region) changes only when
 * the connection changes, so a screen reader is not told about every keystroke.
 */
import { m } from "#lib/i18n/generated/messages.js";
import type { RoomState } from "./room.ts";

/** What the state says, one key per message. */
export type StatusKey =
	| "connecting"
	| "live-saved"
	| "live-saving"
	| "reconnecting"
	| "reconnecting-unsaved"
	| "access-ended"
	| "access-ended-unsaved"
	| "read-only-permission"
	| "read-only-locked"
	| "read-only-refused"
	| "refused-too-large"
	| "refused-room-full"
	| "refused-agenda-locked";

/** The key of the state that the status region shows. */
export function statusKey(state: RoomState): StatusKey {
	if (state.status === "closed") {
		return state.unsaved ? "access-ended-unsaved" : "access-ended";
	}
	// The agenda refusal is shown before the read-only state it causes: it says why editing stopped.
	if (state.refusal === "agenda-locked") return "refused-agenda-locked";
	if (state.readOnly === "permission") return "read-only-permission";
	if (state.readOnly === "locked") return "read-only-locked";
	if (state.readOnly === "refused") return "read-only-refused";
	if (state.refusal !== undefined) return `refused-${state.refusal}`;
	if (state.status === "reconnecting") {
		return state.unsaved ? "reconnecting-unsaved" : "reconnecting";
	}
	if (state.status === "connecting") return "connecting";
	return state.unsaved ? "live-saving" : "live-saved";
}

/** What is spoken for a key: the live states are one announcement ("Connected."), whatever is saved. */
export function spokenKey(key: StatusKey): StatusKey | "live" {
	return key === "live-saved" || key === "live-saving" ? "live" : key;
}

/** The text of a key, visible or spoken. */
export function statusText(key: StatusKey | "live"): string {
	switch (key) {
		case "connecting":
			return m.connection_connecting();
		case "live":
			return m.connection_live();
		case "live-saved":
			return m.connection_live_saved();
		case "live-saving":
			return m.connection_live_saving();
		case "reconnecting":
			return m.connection_reconnecting();
		case "reconnecting-unsaved":
			return m.connection_reconnecting_unsaved();
		case "access-ended":
			return m.connection_access_ended();
		case "access-ended-unsaved":
			return m.connection_access_ended_unsaved();
		case "read-only-permission":
			return m.connection_read_only_permission();
		case "read-only-locked":
			return m.connection_read_only_locked();
		case "read-only-refused":
			return m.connection_read_only_refused();
		case "refused-too-large":
			return m.connection_refused_too_large();
		case "refused-room-full":
			return m.connection_refused_room_full();
		case "refused-agenda-locked":
			return m.connection_refused_agenda_locked();
	}
}
