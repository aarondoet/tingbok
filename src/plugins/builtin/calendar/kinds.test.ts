import { describe, expect, it } from "vitest";
import { createKindRegistry } from "./kinds.ts";

const kind = {
	id: "meeting",
	label: (() => "Meeting") as never,
	defaultEnabled: true,
};

describe("the source kind registry", () => {
	it("keys each kind by its plugin and lists them in order", () => {
		const registry = createKindRegistry();
		registry.register("example", kind);
		registry.register("alpha", { ...kind, id: "todo" });
		expect(registry.get("example/meeting")?.pluginId).toBe("example");
		expect(registry.get("missing/none")).toBeUndefined();
		expect(registry.list().map((item) => item.key)).toEqual([
			"alpha/todo",
			"example/meeting",
		]);
	});

	it("refuses a kind id that is not lower-case words", () => {
		const registry = createKindRegistry();
		expect(() =>
			registry.register("example", { ...kind, id: "Meeting" }),
		).toThrow(RangeError);
		expect(() =>
			registry.register("example", { ...kind, id: "9lives" }),
		).toThrow(RangeError);
	});
});
