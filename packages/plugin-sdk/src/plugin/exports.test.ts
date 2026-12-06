import type { Component } from "svelte";
import { typeStub } from "../../../../tests/helpers/type-stub.ts";
import { describe, expectTypeOf, it } from "vitest";
import type {
	PluginAccess,
	PluginClientExports,
	PluginExports,
} from "../index.ts";

declare module "../index.ts" {
	interface PluginExports {
		"test:calendar": { listEvents(day: string): Promise<string[]> };
	}
	interface PluginClientExports {
		"test:calendar": { CalendarPicker: Component<{ value: string }> };
	}
}

describe("typed exports lookup", () => {
	it("types a server export by plugin id", () => {
		const plugins = typeStub<PluginAccess<PluginExports>>();
		const calendar = plugins.get("test:calendar");
		expectTypeOf(calendar).toEqualTypeOf<
			{ listEvents(day: string): Promise<string[]> } | undefined
		>();
	});

	it("types a component export that another plugin consumes", () => {
		const plugins = typeStub<PluginAccess<PluginClientExports>>();
		const picker = plugins.get("test:calendar", {
			version: "^1.0.0",
		})?.CalendarPicker;
		expectTypeOf(picker).toEqualTypeOf<
			Component<{ value: string }> | undefined
		>();
	});

	it("leaves an unknown plugin's exports unknown", () => {
		const plugins = typeStub<PluginAccess<PluginExports>>();
		expectTypeOf(plugins.get("other:thing")).toEqualTypeOf<unknown>();
	});

	it("accepts any version with true or null, and reports versions as strings", () => {
		const plugins = typeStub<PluginAccess<PluginExports>>();
		plugins.get("test:calendar", { version: true });
		plugins.get("test:calendar", { version: null });
		expectTypeOf(plugins.version("test:calendar")).toEqualTypeOf<
			string | undefined
		>();
		expectTypeOf(
			plugins.satisfies("test:calendar", "^1"),
		).toEqualTypeOf<boolean>();
		// @ts-expect-error: a plugin id needs a namespace
		plugins.get("calendar");
	});
});
