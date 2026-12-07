import { expect, it, vi } from "vitest";

vi.mock("virtual:plugins/manifests", () => ({
	manifests: [
		{ id: "builtin:one", manifest: { id: "builtin:one", version: "1.2.0" } },
		{ id: "builtin:bare", manifest: { id: "builtin:bare", version: "0.1.0" } },
	],
}));
vi.mock("virtual:plugins/client", async () => {
	const { defineClient } = await import("@tingbok/plugin-sdk");
	return {
		clients: {
			"builtin:one": defineClient((ctx) => {
				// The page is only stored and matched here; it is never rendered.
				ctx.ui.route("/hello/:name", (() => undefined) as never);
				return { greeting: "hi" } as never;
			}),
		},
	};
});

const { pageSegments, runtimeFor } = await import("./load.ts");

it("builds the runtime of the enabled, bundled plugins", () => {
	const runtime = runtimeFor(["builtin:one", "builtin:bare"]);
	expect(runtime.access(undefined).get("builtin:one")).toEqual({
		greeting: "hi",
	});
	expect(runtime.access(undefined).version("builtin:bare")).toBe("0.1.0");
	expect(runtime.match(["builtin", "one", "hello", "ada"])?.params).toEqual({
		name: "ada",
	});
});

it("skips the ids that are not bundled, and the plugins that are not enabled", () => {
	const runtime = runtimeFor(["builtin:missing"]);
	expect(runtime.access(undefined).version("builtin:missing")).toBeUndefined();
	expect(runtime.access(undefined).version("builtin:one")).toBeUndefined();
});

it("builds the segments of a page path", () => {
	expect(pageSegments("builtin", "todos", undefined)).toEqual([
		"builtin",
		"todos",
	]);
	expect(pageSegments("builtin", "todos", "tasks//3/")).toEqual([
		"builtin",
		"todos",
		"tasks",
		"3",
	]);
});
