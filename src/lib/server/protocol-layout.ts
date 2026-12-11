/**
 * The protocol page's pane layout, a per-user setting (SPEC 7.1). Anonymous visitors have no stored
 * layout and get the default; a signed-in user's choice is read and written through the user's row.
 */
import type { Executor } from "./db/user-settings.ts";
import {
	defineUserSetting,
	readUserSetting,
	writeUserSetting,
} from "./db/user-settings.ts";
import {
	DEFAULT_LAYOUT,
	LayoutChoice,
	type Layout,
} from "#lib/editor/preview/layout.ts";

/** The layout setting: its key, its schema and the default (decided 2026-12-11). */
export const PROTOCOL_LAYOUT = defineUserSetting<Layout>(
	"protocol.layout",
	LayoutChoice,
	DEFAULT_LAYOUT,
);

/** The layout a user has stored, or the default for anonymous visitors and users without a choice. */
export function readProtocolLayout(
	db: Executor,
	userId: string | undefined,
): Promise<Layout> {
	return userId === undefined
		? Promise.resolve(DEFAULT_LAYOUT)
		: readUserSetting(db, userId, PROTOCOL_LAYOUT);
}

/** Stores a user's layout inside the caller's transaction. */
export function writeProtocolLayout(
	tx: Executor,
	userId: string,
	layout: Layout,
): Promise<void> {
	return writeUserSetting(tx, userId, PROTOCOL_LAYOUT, layout);
}
