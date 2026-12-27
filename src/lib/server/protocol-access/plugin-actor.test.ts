import { describe, expect, it } from "vitest";
import type { Actor } from "../permissions/types.ts";
import { pluginAuditActor } from "./plugin-actor.ts";

const groups = new Set<string>();

describe("who the audit log names for a plugin's change", () => {
	it.each([
		[{ kind: "system" }, { kind: "plugin", id: "acme:notes" }],
		[
			{ kind: "user", id: "ada", groups },
			{ kind: "user", id: "ada", plugin: "acme:notes" },
		],
		[{ kind: "anonymous" }, { kind: "anonymous" }],
	] as [Actor, object][])("for %o", (actor, named) => {
		expect(pluginAuditActor("acme:notes", actor)).toEqual(named);
	});
});
