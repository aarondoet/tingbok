/*
 * The agenda lock as the editors see it (SPEC §6.6, the soft lock): a locked agenda may not have its
 * headings or their order changed by a user without the override. The server enforces it; the
 * editors refuse the same changes first, so the user is told at once.
 *
 * Pure and isomorphic: string operations only.
 */
import { agendaOutline, sameOutline } from "#lib/syntax/outline.ts";

/** The lock as one editor sees it: whether the agenda is locked, and whether this user may override it. */
export type AgendaLock = { locked: boolean; override: boolean };

/** Whether this user's lock forbids changing the agenda's structure at all. */
export function structureLocked(lock: AgendaLock | undefined): boolean {
	return lock !== undefined && lock.locked && !lock.override;
}

/** Whether a text change is refused: the agenda is locked for this user and the change alters its outline. */
export function refusesAgendaChange(
	lock: AgendaLock | undefined,
	before: string,
	after: string,
): boolean {
	return (
		structureLocked(lock) &&
		!sameOutline(agendaOutline(before), agendaOutline(after))
	);
}

/**
 * The lock an editor shows: the agenda is locked when the page loaded it locked, or when the server
 * has just refused a change of the agenda (the lock is then known to the page before any reload).
 */
export function agendaLockOf(state: {
	lockedAt: boolean;
	refusal: "too-large" | "room-full" | "agenda-locked" | undefined;
	override: boolean;
}): AgendaLock {
	return {
		locked: state.lockedAt || state.refusal === "agenda-locked",
		override: state.override,
	};
}
