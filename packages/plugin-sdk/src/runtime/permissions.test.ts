import { describe, expect, it, vi } from "vitest";
import type { I18nKey } from "../i18n/types.ts";
import {
	assertOwned,
	buildRegistry,
	ownerOf,
	PermissionRegistryError,
	permissionRegistrar,
	type PermissionSet,
} from "./permissions.ts";
import type { PermissionDef, PermissionId } from "../plugin/permissions.ts";

const label = (() => "label") as unknown as I18nKey;

function def(
	id: PermissionId,
	scope: PermissionDef["scope"] = "global",
	impliedBy?: PermissionId[],
	rule?: PermissionDef["rule"],
): PermissionDef {
	return { id, scope, label, impliedBy, rule };
}

function set(owner: string, ...permissions: PermissionDef[]): PermissionSet {
	return { owner, permissions };
}

function errorOf(run: () => unknown): PermissionRegistryError {
	try {
		run();
	} catch (error) {
		if (error instanceof PermissionRegistryError) return error;
		throw error;
	}
	throw new Error("expected a PermissionRegistryError");
}

describe("ownership", () => {
	it("finds the owner of an id: core, or the plugin before the first dot", () => {
		expect(ownerOf("core:protocol.read")).toBe("core");
		expect(ownerOf("builtin:people.manage")).toBe("builtin:people");
		expect(ownerOf("builtin:people.groups.manage")).toBe("builtin:people");
		expect(ownerOf("odd")).toBe("odd");
	});

	it("rejects malformed ids and ids outside the owner's namespace", () => {
		expect(() => assertOwned("core", "core:protocol.read")).not.toThrow();
		expect(() =>
			assertOwned("builtin:people", "builtin:people.manage"),
		).not.toThrow();
		expect(errorOf(() => assertOwned("core", "core:Protocol")).message).toMatch(
			/Invalid permission id "core:Protocol"/,
		);
		const foreign = errorOf(() =>
			assertOwned("builtin:todos", "core:protocol.read"),
		);
		expect(foreign.message).toBe(
			'builtin:todos may not register "core:protocol.read": its permissions start with "builtin:todos."',
		);
		expect(foreign.owner).toBe("builtin:todos");
		expect(
			errorOf(() => assertOwned("core", "builtin:people.manage")).message,
		).toMatch(/start with "core:"/);
	});

	it("lets a registrar register only its own permissions", () => {
		const plugin = permissionRegistrar("builtin:people");
		plugin.registerPermission(
			def("builtin:people.manage", "global", ["core:meeting-type.admin"]),
		);
		expect(() =>
			plugin.registerPermission(def("core:protocol.read", "type")),
		).toThrow(PermissionRegistryError);
		expect(plugin.set.owner).toBe("builtin:people");
		expect(plugin.set.permissions.map((p) => p.id)).toEqual([
			"builtin:people.manage",
		]);
		expect(() => permissionRegistrar("people")).toThrow(
			/Invalid owner "people"/,
		);
	});
});

describe("buildRegistry", () => {
	it("defaults the rule to admin and resolves direct and transitive implications", () => {
		const registry = buildRegistry([
			set(
				"core",
				def("core:a.read", "type", ["core:a.internal"], { level: "public" }),
				def("core:a.internal", "type", ["core:a.edit"], { level: "internal" }),
				def("core:a.edit", "type", [], { level: "editorial" }),
				def("core:x.admin"),
			),
		]);
		const read = registry.get("core:a.read")!;
		expect(read.owner).toBe("core");
		expect(read.impliedBy).toEqual(["core:a.internal"]);
		expect([...read.sources].sort()).toEqual([
			"core:a.edit",
			"core:a.internal",
		]);
		expect([...registry.get("core:a.edit")!.implies].sort()).toEqual([
			"core:a.internal",
			"core:a.read",
		]);
		expect(registry.get("core:x.admin")!.rule).toEqual({ admin: true });
		expect(registry.get("core:x.admin")!.label).toBe(label);
		expect(registry.get("core:nope.read")).toBeUndefined();
		expect(registry.all().map((p) => p.id)).toEqual([
			"core:a.read",
			"core:a.internal",
			"core:a.edit",
			"core:x.admin",
		]);
		expect(registry.warnings).toEqual([]);
	});

	it("rejects a duplicate id and a foreign id", () => {
		expect(
			errorOf(() =>
				buildRegistry([set("core", def("core:a.read"), def("core:a.read"))]),
			).message,
		).toBe('Permission "core:a.read" is registered twice');
		expect(() =>
			buildRegistry([set("builtin:people", def("core:a.read"))]),
		).toThrow(PermissionRegistryError);
	});

	it("rejects a rule that does not fit the scope", () => {
		expect(
			errorOf(() =>
				buildRegistry([
					set("core", def("core:a.read", "global", [], { level: "public" })),
				]),
			).message,
		).toBe('Permission "core:a.read": a level rule needs type scope');
		expect(
			errorOf(() =>
				buildRegistry([
					set("core", def("core:a.read", "type", [], { anyType: "manage" })),
				]),
			).message,
		).toBe('Permission "core:a.read": a anyType rule needs global scope');
		expect(
			errorOf(() =>
				buildRegistry([
					set("core", def("core:a.read", "type", [], { anyone: true })),
				]),
			).message,
		).toBe('Permission "core:a.read": a anyone rule needs global scope');
		expect(
			buildRegistry([
				set("core", def("core:a.read", "global", [], { anyone: true })),
			]).get("core:a.read")?.rule,
		).toEqual({ anyone: true });
	});

	it("allows type ⇒ type, global ⇒ global and global ⇒ type, and rejects type ⇒ global naming it", () => {
		const registry = buildRegistry([
			set(
				"core",
				def("core:t.one", "type", ["core:t.two", "core:g.one"]),
				def("core:t.two", "type"),
				def("core:g.one", "global", ["core:g.two"]),
				def("core:g.two", "global"),
			),
		]);
		expect([...registry.get("core:t.one")!.sources].sort()).toEqual([
			"core:g.one",
			"core:g.two",
			"core:t.two",
		]);
		const error = errorOf(() =>
			buildRegistry([
				set("core", def("core:t.one", "type")),
				set(
					"builtin:people",
					def("builtin:people.manage", "global", ["core:t.one"]),
				),
			]),
		);
		expect(error.message).toBe(
			"A type-scoped permission cannot imply a global one: core:t.one ⇒ builtin:people.manage (declared by builtin:people)",
		);
		expect(error.owner).toBe("builtin:people");
	});

	it("fails on a cycle with a readable error naming it and its declarer", () => {
		const cycle = errorOf(() =>
			buildRegistry([
				set("core", def("core:a.one", "global", ["builtin:people.three"])),
				set(
					"builtin:people",
					def("builtin:people.two", "global", ["core:a.one"]),
					def("builtin:people.three", "global", ["builtin:people.two"]),
				),
			]),
		);
		expect(cycle.message).toBe(
			"Permission implications form a cycle: core:a.one ⇒ builtin:people.two ⇒ builtin:people.three ⇒ core:a.one",
		);
		expect(cycle.owner).toBe("builtin:people");
		expect(
			errorOf(() =>
				buildRegistry([
					set("core", def("core:a.one", "global", ["core:a.one"])),
				]),
			).message,
		).toBe("Permission implications form a cycle: core:a.one ⇒ core:a.one");
	});

	it("skips unknown sources: silently for an absent plugin, with a warning for core or an enabled plugin", () => {
		const warn = vi.fn();
		const registry = buildRegistry(
			[
				set("core", def("core:a.one", "global", ["core:a.typo"])),
				set("builtin:people"),
				set(
					"builtin:todos",
					def("builtin:todos.manage", "global", [
						"builtin:people.manage",
						"builtin:calendar.read",
						"core:a.one",
						"core:a.one",
					]),
				),
			],
			warn,
		);
		const warnings = [
			{ owner: "core", target: "core:a.one", source: "core:a.typo" },
			{
				owner: "builtin:todos",
				target: "builtin:todos.manage",
				source: "builtin:people.manage",
			},
		];
		expect(registry.warnings).toEqual(warnings);
		expect(warn.mock.calls.map(([warning]) => warning)).toEqual(warnings);
		expect(registry.get("core:a.one")!.impliedBy).toEqual([]);
		expect(registry.get("builtin:todos.manage")!.impliedBy).toEqual([
			"core:a.one",
		]);
		// Warnings are optional to observe.
		expect(
			buildRegistry([set("core", def("core:a.one", "global", ["core:a.typo"]))])
				.warnings,
		).toHaveLength(1);
	});
});
