import { beforeEach, describe, expect, it } from "vitest";
import { m } from "#lib/i18n/generated/messages.js";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	buildOverview,
	levelText,
	type Overview,
	ruleText,
} from "./overview.ts";
import {
	buildRegistry,
	permissionRegistrar,
} from "@tingbok/plugin-sdk/runtime";

useLocale("en");

const core = permissionRegistrar("core");
core.registerPermission({
	id: "core:a.read",
	scope: "type",
	rule: { level: "public" },
	label: m.permission_protocol_read,
	impliedBy: ["core:a.read-internal"],
	uses: ["src/a.ts"],
});
core.registerPermission({
	id: "core:a.read-internal",
	scope: "type",
	rule: { level: "internal" },
	label: m.permission_protocol_read_internal,
	impliedBy: ["core:a.edit"],
});
core.registerPermission({
	id: "core:a.edit",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_protocol_edit,
});
core.registerPermission({
	id: "core:x.admin",
	scope: "global",
	label: m.permission_plugin_manage,
	impliedBy: ["core:typo.here"],
});

const demo = permissionRegistrar("demo:notes");
demo.registerPermission({
	id: "demo:notes.view",
	scope: "type",
	rule: { level: "public" },
	label: m.permission_protocol_read,
	impliedBy: ["core:a.edit"],
	uses: ["src/demo.ts"],
});

const warnings: unknown[] = [];
const registry = buildRegistry([core.set, demo.set], (w) => warnings.push(w));

let overview: Overview;
beforeEach(() => {
	overview = buildOverview({
		registry,
		groups: [
			{
				name: "board",
				lastSeenAt: Temporal.Instant.from("2026-12-05T10:00:00Z"),
			},
		],
		access: [
			{ typeId: "t2", level: "public", groupName: "board" },
			{ typeId: "t1", level: "internal", groupName: "board" },
			{ typeId: "t1", level: "manage", groupName: "chair" },
		],
		adminGroup: "admin",
	});
});

describe("the rule texts", () => {
	it("names every kind of rule", () => {
		expect(ruleText({ admin: true })).toBe("Admins");
		expect(ruleText({ authenticated: true })).toBe("Any signed-in user");
		expect(ruleText({ anyone: true })).toBe(
			"Everyone, anonymous visitors included",
		);
		expect(ruleText({ level: "manage" })).toBe(
			"Manage or higher on the meeting type",
		);
		expect(ruleText({ anyType: "public" })).toBe(
			"Public or higher on at least one meeting type",
		);
	});

	it("names every level", () => {
		expect(
			["public", "internal", "editorial", "manage"].map((level) =>
				levelText(level as "public"),
			),
		).toEqual(["Public", "Internal", "Editorial", "Manage"]);
	});
});

describe("the permissions", () => {
	const byId = (id: string) => overview.permissions.find((p) => p.id === id)!;

	it("lists every permission, sorted by id", () => {
		expect(overview.permissions.map((p) => p.id)).toEqual([
			"core:a.edit",
			"core:a.read",
			"core:a.read-internal",
			"core:x.admin",
			"demo:notes.view",
		]);
	});

	it("gives owner, scope, rule, label and uses", () => {
		expect(byId("core:a.read")).toMatchObject({
			owner: "core",
			scope: "Per meeting type",
			rule: "Public or higher on the meeting type",
			label: "Read protocols (public version)",
			uses: ["src/a.ts"],
		});
		expect(byId("core:x.admin")).toMatchObject({
			scope: "Instance-wide",
			rule: "Admins",
			uses: [],
			owner: "core",
		});
		expect(byId("demo:notes.view").owner).toBe("demo:notes");
	});

	it("shows direct and effective implications both ways", () => {
		expect(byId("core:a.read").impliedBy).toEqual({
			direct: ["core:a.read-internal"],
			effective: ["core:a.edit", "core:a.read-internal"],
		});
		expect(byId("core:a.edit").implies).toEqual({
			direct: ["core:a.read-internal", "demo:notes.view"],
			effective: ["core:a.read", "core:a.read-internal", "demo:notes.view"],
		});
		expect(byId("core:a.read").implies).toEqual({ direct: [], effective: [] });
	});

	it("reports an implication from an unregistered source as a warning", () => {
		expect(overview.warnings).toEqual([
			"core implies core:x.admin from core:typo.here, which is not registered. This implication grants nothing.",
		]);
		expect(warnings).toHaveLength(1);
	});
});

describe("the known groups", () => {
	it("is the union of the snapshot, the admin group and the access lists, sorted by name", () => {
		expect(overview.groups.map((group) => group.name)).toEqual([
			"admin",
			"board",
			"chair",
		]);
	});

	it("shows when a sign-in last sent a group, if one did", () => {
		const [admin, board, chair] = overview.groups;
		expect(admin!.lastSeenAt).toBeUndefined();
		expect(board!.lastSeenAt?.toString()).toBe("2026-12-05T10:00:00Z");
		expect(chair!.lastSeenAt).toBeUndefined();
	});

	it("lists where each group is used: the admin group first, then the lists", () => {
		const [admin, board, chair] = overview.groups;
		expect(admin!.uses).toEqual([
			"Admin group: administration of the instance",
		]);
		expect(board!.uses).toEqual([
			"Access list of meeting type t1: Internal",
			"Access list of meeting type t2: Public",
		]);
		expect(chair!.uses).toEqual(["Access list of meeting type t1: Manage"]);
	});

	it("lists the admin group even when nothing else names it", () => {
		const only = buildOverview({
			registry,
			groups: [],
			access: [],
			adminGroup: "admin",
		});
		expect(only.groups).toEqual([
			{
				name: "admin",
				lastSeenAt: undefined,
				uses: ["Admin group: administration of the instance"],
			},
		]);
	});
});
