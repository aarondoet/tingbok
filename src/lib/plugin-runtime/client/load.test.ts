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

vi.mock("#lib/remote/plugin-actions.remote.ts", () => ({
	callPluginAction: vi.fn(async (call: unknown) => ({ called: call })),
}));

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

it("gives the runtime a caller that runs the action through callPluginAction", async () => {
	const runtime = runtimeFor(["builtin:one"]);
	expect(
		await runtime.callAction?.("builtin:one" as never, "go", { a: 1 }),
	).toEqual({ called: { plugin: "builtin:one", name: "go", input: { a: 1 } } });
});

it("warns in development when a bundled plugin reads a plugin it does not declare", () => {
	vi.stubEnv("DEV", true);
	const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
	try {
		runtimeFor(["builtin:one", "builtin:bare"])
			.access("builtin:one")
			.get("builtin:bare");
		expect(warn).toHaveBeenCalledWith(
			"builtin:one reads builtin:bare, which it does not declare as a dependency",
		);
		runtimeFor(["builtin:one"]).slots("builtin:one/entry.end");
		expect(warn).toHaveBeenCalledWith(
			"The slot entry.end is used, but the manifest of builtin:one does not declare it",
		);
	} finally {
		warn.mockRestore();
		vi.unstubAllEnvs();
	}
});

it("does not warn outside development", () => {
	vi.stubEnv("DEV", false);
	const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
	try {
		runtimeFor(["builtin:one", "builtin:bare"])
			.access("builtin:one")
			.get("builtin:bare");
		expect(warn).not.toHaveBeenCalled();
	} finally {
		warn.mockRestore();
		vi.unstubAllEnvs();
	}
});
