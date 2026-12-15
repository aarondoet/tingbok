import { expect, it } from "vitest";
import { ADMIN_SECTIONS, permittedAdminSections } from "./admin-sections.ts";

it("lists the sections whose permission the user holds, in sidebar order", () => {
	const granted = new Set(["core:audit.read", "core:plugin.manage"]);
	expect(
		permittedAdminSections((permission) => granted.has(permission)),
	).toEqual(["plugins", "audit"]);
});

it("lists nothing for a user who holds no admin permission", () => {
	expect(permittedAdminSections(() => false)).toEqual([]);
	expect(ADMIN_SECTIONS).toHaveLength(7);
});
