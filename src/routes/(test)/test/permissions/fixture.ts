/*
 * Test-only permissions (marker `tingbok-test-route`). Builds with test routes register a fixture
 * plugin's permissions, one with an implication of a core permission and one with an implication
 * of its own, and one implication whose source is not registered, so the permissions overview can
 * show plugin rows before the plugin runtime exists (P3). Other builds register nothing, and the
 * code is folded away.
 */
import { m } from "#lib/i18n/generated/messages.js";
import { logger } from "#lib/server/log.ts";
import {
	type PermissionSet,
	permissionRegistrar,
} from "#lib/server/permissions/registry.ts";

const MARKER = "tingbok-test-route";

/** The fixture's permission sets: none unless test routes are built in. */
export function fixturePermissionSets(): PermissionSet[] {
	if (!__TEST_ROUTES__) return [];
	const fixture = permissionRegistrar("fixture:notes");
	fixture.registerPermission({
		id: "fixture:notes.read",
		scope: "type",
		rule: { level: "internal" },
		label: m.permission_fixture_notes_read,
		impliedBy: ["core:protocol.edit"],
	});
	fixture.registerPermission({
		id: "fixture:notes.export",
		scope: "global",
		label: m.permission_fixture_notes_export,
		impliedBy: ["core:audit.read", "core:nothing.here"],
	});
	logger.info({ marker: MARKER }, "Test fixture permissions registered");
	return [fixture.set];
}
