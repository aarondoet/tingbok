import { describe, expect, it } from "vitest";
import { createHandlerRegistry, outboxHandlers } from "./registry.ts";

const handle = async () => {};

describe("handler registry", () => {
	it("finds handlers by name and by event", () => {
		const registry = createHandlerRegistry();
		const mail = { name: "core:mail", events: ["core:user.created"], handle };
		const hook = {
			name: "core:hooks",
			events: ["core:user.created", "core:user.deleted"],
			handle,
		};
		registry.register(mail);
		registry.register(hook);
		expect(registry.get("core:mail")).toBe(mail);
		expect(registry.get("core:none")).toBeUndefined();
		expect(registry.forEvent("core:user.created")).toEqual([mail, hook]);
		expect(registry.forEvent("core:user.deleted")).toEqual([hook]);
		expect(registry.forEvent("core:other.event")).toEqual([]);
	});

	it("rejects malformed names and duplicates", () => {
		const registry = createHandlerRegistry();
		expect(() =>
			registry.register({ name: "Bad Name", events: [], handle }),
		).toThrow('Invalid outbox handler name "Bad Name"');
		expect(() =>
			registry.register({ name: "core:ok", events: ["nope"], handle }),
		).toThrow('lists the invalid event name "nope"');
		registry.register({ name: "core:ok", events: [], handle });
		expect(() =>
			registry.register({ name: "core:ok", events: [], handle }),
		).toThrow('"core:ok" is already registered');
	});

	it("has an instance registry that starts empty", () => {
		expect(outboxHandlers.forEvent("core:user.created")).toEqual([]);
	});
});
