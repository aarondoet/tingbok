import { describe, expect, it } from "vitest";
import { actionTypesSource } from "./actions-types.ts";

describe("the generated action declarations", () => {
	it("augments PluginActions with each server entry's actions, relative to the output file", () => {
		const source = actionTypesSource(
			[
				{ id: "builtin:todos", server: "/repo/plugins/todos/server.ts" },
				{ id: "myorg:budget", server: "/repo/plugins/budget/server.ts" },
			],
			"/repo/src/lib/plugin-runtime/generated/plugin-actions.ts",
		);
		expect(source).toContain('import type { ActionsOfEntry } from "@tingbok/plugin-sdk";');
		expect(source).toContain(
			'"builtin:todos": ActionsOfEntry<typeof import("../../../../plugins/todos/server.ts")["default"]>;',
		);
		expect(source).toContain('"myorg:budget": ActionsOfEntry<');
		expect(source).toContain('declare module "@tingbok/plugin-sdk"');
	});

	it("imports a server file beside the output with a ./ path", () => {
		const source = actionTypesSource(
			[{ id: "local:one", server: "/repo/src/lib/plugin-runtime/generated/one.ts" }],
			"/repo/src/lib/plugin-runtime/generated/plugin-actions.ts",
		);
		expect(source).toContain('typeof import("./one.ts")');
	});

	it("declares no members for a host without plugins", () => {
		const source = actionTypesSource(
			[],
			"/repo/src/lib/plugin-runtime/generated/plugin-actions.ts",
		);
		expect(source).toContain("interface PluginActions {\n\t}");
		expect(source).toContain("export {};");
	});
});
