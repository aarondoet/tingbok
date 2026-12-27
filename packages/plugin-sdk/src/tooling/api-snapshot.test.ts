import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
	type ApiSnapshot,
	apiChanges,
	canonicalType,
	checkApiVersion,
	formatSnapshot,
	isCurrentSnapshot,
	type Json,
	leaves,
	parseSnapshot,
	requiredBump,
	serialize,
} from "./api-snapshot.ts";

function snapshot(version: string, api: Record<string, Json>): ApiSnapshot {
	return { id: "builtin:test", version, api };
}

const base = snapshot("1.2.0", {
	exports: { server: { greet: "(name: string) => string" }, client: {} },
	actions: { save: "test.save" },
	events: { saved: "event" },
	settings: {
		global: { schema: "object", entries: { limit: { schema: "number" } } },
	},
});

describe("serialize", () => {
	it("keeps primitives, arrays and nulls and drops undefined", () => {
		expect(serialize(null)).toBeNull();
		expect(serialize("a")).toBe("a");
		expect(serialize(3)).toBe(3);
		expect(serialize(true)).toBe(true);
		expect(serialize(undefined)).toBeUndefined();
		expect(serialize([1, undefined, "x"])).toEqual([1, null, "x"]);
	});

	it("writes bigints and symbols as text", () => {
		expect(serialize(10n)).toBe("10");
		expect(serialize(Symbol.for("s"))).toBe("Symbol(s)");
	});

	it("records a function as a marker and a message reference as its key", () => {
		const message = Object.assign(() => "", { key: "m.title" });
		expect(serialize(() => 1)).toBe("function");
		expect(serialize(message)).toEqual({ message: "m.title" });
	});

	it("sorts object keys and skips undefined members", () => {
		expect(serialize({ b: 1, a: undefined, c: { y: 2, x: 1 } })).toEqual({
			b: 1,
			c: { y: 2, x: 1 },
		});
		expect(Object.keys(serialize({ b: 1, a: 2 }) as object)).toEqual([
			"a",
			"b",
		]);
	});

	it("describes a valibot schema by its type and its nested entries", () => {
		const settings = v.object({
			limit: v.number(),
			label: v.optional(v.string()),
		});
		expect(serialize(settings)).toEqual({
			schema: "object",
			entries: {
				label: { schema: "optional", wrapped: { schema: "string" } },
				limit: { schema: "number" },
			},
		});
		expect(serialize(v.array(v.string()))).toEqual({
			schema: "array",
			item: { schema: "string" },
		});
		expect(serialize(v.union([v.string(), v.number()]))).toEqual({
			schema: "union",
			options: [{ schema: "string" }, { schema: "number" }],
		});
	});

	it("marks a shared object twice as data, and a cycle as a cycle", () => {
		const shared = { x: 1 };
		expect(serialize({ a: shared, b: shared })).toEqual({
			a: { x: 1 },
			b: { x: 1 },
		});
		const cyclic: Record<string, unknown> = { name: "loop" };
		cyclic.self = cyclic;
		expect(serialize(cyclic)).toEqual({ name: "loop", self: "cycle" });
	});
});

describe("leaves", () => {
	it("flattens nested objects and arrays into dotted paths", () => {
		expect(leaves({ a: { b: 1, c: ["x", null] } })).toEqual(
			new Map([
				["a.b", "1"],
				["a.c[0]", '"x"'],
				["a.c[1]", "null"],
			]),
		);
	});

	it("has no leaves for empty containers", () => {
		expect(leaves({ a: {}, b: [] })).toEqual(new Map());
	});
});

describe("apiChanges and requiredBump", () => {
	it("reports nothing for an identical API", () => {
		expect(apiChanges(base.api, base.api)).toEqual([]);
		expect(requiredBump([])).toBe("none");
	});

	it("treats a removed or changed leaf as a major change", () => {
		const removed = apiChanges(base.api, {
			...base.api,
			actions: {},
		});
		expect(removed).toEqual([{ path: "actions.save", kind: "removed" }]);
		expect(requiredBump(removed)).toBe("major");

		const changed = apiChanges(base.api, {
			...base.api,
			exports: { server: { greet: "(name: number) => string" }, client: {} },
		});
		expect(changed).toEqual([
			{ path: "exports.server.greet", kind: "changed" },
		]);
		expect(requiredBump(changed)).toBe("major");
	});

	it("treats an added leaf as a minor change", () => {
		const added = apiChanges(base.api, {
			...base.api,
			events: { saved: "event", deleted: "event" },
		});
		expect(added).toEqual([{ path: "events.deleted", kind: "added" }]);
		expect(requiredBump(added)).toBe("minor");
	});

	it("gives a major change precedence over an addition", () => {
		const both = apiChanges(base.api, {
			...base.api,
			actions: { renamed: "test.save" },
			events: { saved: "event", deleted: "event" },
		});
		expect(requiredBump(both)).toBe("major");
	});
});

describe("checkApiVersion", () => {
	it("accepts a new plugin with any version", () => {
		const result = checkApiVersion(undefined, snapshot("0.1.0", base.api));
		expect(result).toEqual({
			ok: true,
			required: "none",
			changes: [],
			warnings: [],
			message: "builtin:test: new plugin, version 0.1.0",
		});
	});

	it("accepts an unchanged API at the same or a higher version", () => {
		expect(checkApiVersion(base, snapshot("1.2.0", base.api)).ok).toBe(true);
		expect(checkApiVersion(base, snapshot("1.2.1", base.api)).ok).toBe(true);
	});

	it("refuses a version that went down without an API change", () => {
		const result = checkApiVersion(base, snapshot("1.1.9", base.api));
		expect(result.ok).toBe(false);
		expect(result.message).toBe(
			"builtin:test: version 1.1.9 is lower than 1.2.0",
		);
	});

	it("needs a minor bump for an addition", () => {
		const head = snapshot("1.2.1", {
			...base.api,
			events: { saved: "event", deleted: "event" },
		});
		const result = checkApiVersion(base, head);
		expect(result.ok).toBe(false);
		expect(result.required).toBe("minor");
		expect(result.message).toBe(
			"builtin:test: the public API changed (events.deleted added) and needs at least 1.3.0; found 1.2.1",
		);
		expect(checkApiVersion(base, { ...head, version: "1.3.0" }).ok).toBe(true);
	});

	it("needs a major bump for a removal, and any higher version satisfies it", () => {
		const head = snapshot("1.3.0", { ...base.api, actions: {} });
		const result = checkApiVersion(base, head);
		expect(result.ok).toBe(false);
		expect(result.required).toBe("major");
		expect(result.message).toContain("needs at least 2.0.0");
		expect(checkApiVersion(base, { ...head, version: "2.0.0" }).ok).toBe(true);
	});

	it("takes a minor bump for any change to a 0.x plugin, a removal included", () => {
		const zero = snapshot("0.2.0", {
			events: { saved: "event", deleted: "event" },
		});
		const added = checkApiVersion(
			zero,
			snapshot("0.2.0", {
				events: { saved: "event", deleted: "event", archived: "event" },
			}),
		);
		expect(added.required).toBe("minor");
		expect(added.message).toBe(
			"builtin:test: the public API changed (events.archived added) and needs at least 0.3.0; found 0.2.0",
		);
		const removed = snapshot("0.2.1", { events: { saved: "event" } });
		const result = checkApiVersion(zero, removed);
		expect(result.ok).toBe(false);
		expect(result.required).toBe("major");
		expect(result.message).toBe(
			"builtin:test: the public API changed (events.deleted removed) and needs at least 0.3.0; found 0.2.1",
		);
		expect(checkApiVersion(zero, { ...removed, version: "0.3.0" }).ok).toBe(
			true,
		);
		expect(checkApiVersion(zero, { ...removed, version: "1.0.0" }).ok).toBe(
			true,
		);
	});

	it("summarises long change lists", () => {
		const many = Object.fromEntries(
			Array.from({ length: 7 }, (_, i) => [`e${i}`, "event"]),
		);
		const head = snapshot("1.2.0", {
			...base.api,
			events: { saved: "event", ...many },
		});
		const result = checkApiVersion(base, head);
		expect(result.message).toContain(
			"(7 changes: events.e0 added, events.e1 added, events.e2 added, events.e3 added, events.e4 added, and 2 more)",
		);
	});
});

describe("deprecation warnings", () => {
	const deprecatedBase: ApiSnapshot = {
		...base,
		version: "1.2.0",
		deprecated: ["exports.server.greet"],
	};

	it("does not warn about a removal that the previous release deprecated", () => {
		const head = snapshot("2.0.0", {
			...base.api,
			exports: { server: {}, client: {} },
		});
		const result = checkApiVersion(deprecatedBase, head);
		expect(result.ok).toBe(true);
		expect(result.warnings).toEqual([]);
	});

	it("does not warn about a removed hook point or permission that the previous release deprecated", () => {
		const previous: ApiSnapshot = {
			...base,
			version: "1.2.0",
			api: {
				...base.api,
				hookPoints: { "mail.sent": { name: "mail.sent" } },
				permissions: { "mail:x.open": { scope: "global" } },
			},
			deprecated: ["hookPoints.mail.sent", "permissions.mail:x.open"],
		};
		const head = snapshot("2.0.0", {
			...base.api,
			hookPoints: {},
			permissions: {},
		});
		expect(checkApiVersion(previous, head).warnings).toEqual([]);
		const unlisted = checkApiVersion({ ...previous, deprecated: [] }, head);
		expect(unlisted.warnings).toHaveLength(2);
	});

	it("warns, without failing, about a removal the previous release did not deprecate", () => {
		const head = snapshot("2.0.0", { ...base.api, actions: {} });
		const result = checkApiVersion(base, head);
		expect(result.ok).toBe(true);
		expect(result.warnings).toEqual([
			"actions.save was removed without being deprecated in 1.2.0",
		]);
	});

	it("warns about a change of a member that was not deprecated, and covers nested paths", () => {
		const head = snapshot("2.0.0", {
			...base.api,
			exports: { server: { greet: "(name: number) => string" }, client: {} },
		});
		expect(checkApiVersion(base, head).warnings).toEqual([
			"exports.server.greet was changed without being deprecated in 1.2.0",
		]);
		const nested = checkApiVersion(
			{
				...base,
				api: { exports: { server: { greet: { a: 1 } }, client: {} } },
				deprecated: ["exports.server.greet"],
			},
			snapshot("2.0.0", {
				exports: { server: { greet: { a: 2 } }, client: {} },
			}),
		);
		expect(nested.warnings).toEqual([]);
	});

	it("treats the items of a deprecated array member as deprecated too", () => {
		const previous = {
			...base,
			api: { exports: { server: { items: ["a", "b"] }, client: {} } },
			deprecated: ["exports.server.items"],
		};
		const head = snapshot("2.0.0", {
			exports: { server: { items: ["a"] }, client: {} },
		});
		expect(checkApiVersion(previous, head).warnings).toEqual([]);
		const unlisted = checkApiVersion({ ...previous, deprecated: [] }, head);
		expect(unlisted.warnings).toEqual([
			"exports.server.items[1] was removed without being deprecated in 1.2.0",
		]);
	});

	it("does not warn about additions, nor for a 0.x plugin, which may break freely", () => {
		const added = checkApiVersion(
			base,
			snapshot("1.3.0", {
				...base.api,
				events: { saved: "event", archived: "event" },
			}),
		);
		expect(added.warnings).toEqual([]);
		const zero = checkApiVersion(
			snapshot("0.2.0", { actions: { save: "test.save" } }),
			snapshot("1.0.0", {}),
		);
		expect(zero.ok).toBe(true);
		expect(zero.warnings).toEqual([]);
	});

	it("accepts 1.0.0 after a 0.x removal, since 0.x may break at any time", () => {
		const result = checkApiVersion(
			snapshot("0.3.0", { actions: { save: "test.save" } }),
			snapshot("1.0.0", {}),
		);
		expect(result.ok).toBe(true);
		expect(result.required).toBe("major");
	});
});

describe("formatSnapshot and parseSnapshot", () => {
	it("writes the deprecated list only when it is not empty, and reads it back", () => {
		const withList = formatSnapshot({
			...base,
			deprecated: ["exports.server.greet"],
		});
		expect(JSON.parse(withList).deprecated).toEqual(["exports.server.greet"]);
		expect(parseSnapshot(withList).deprecated).toEqual([
			"exports.server.greet",
		]);
		const without = formatSnapshot({ ...base, deprecated: [] });
		expect(JSON.parse(without)).not.toHaveProperty("deprecated");
		expect(parseSnapshot(without).deprecated).toBeUndefined();
	});

	it("refuses a deprecated list that is not a list of paths", () => {
		const text = JSON.stringify({
			id: "builtin:test",
			version: "1.0.0",
			api: {},
			deprecated: [1],
		});
		expect(() => parseSnapshot(text)).toThrow("not a plugin API snapshot");
	});
});

describe("formatSnapshot and parseSnapshot", () => {
	it("writes sorted keys with tabs and a final newline, and reads them back", () => {
		const text = formatSnapshot(snapshot("1.0.0", { z: 1, a: { d: 1, c: 2 } }));
		expect(text).toBe(
			'{\n\t"api": {\n\t\t"a": {\n\t\t\t"c": 2,\n\t\t\t"d": 1\n\t\t},\n\t\t"z": 1\n\t},\n\t"id": "builtin:test",\n\t"version": "1.0.0"\n}\n',
		);
		expect(parseSnapshot(text)).toEqual(
			snapshot("1.0.0", { a: { c: 2, d: 1 }, z: 1 }),
		);
	});

	it("refuses a file that is not a snapshot", () => {
		expect(() => parseSnapshot("[]")).toThrow(/not a plugin API snapshot/);
		expect(() => parseSnapshot('{"id":"x","version":"1.0.0"}')).toThrow(
			/not a plugin API snapshot/,
		);
	});
});

describe("snapshot text and version messages, further cases", () => {
	it("sorts keys inside arrays and keeps null members", () => {
		const text = formatSnapshot(
			snapshot("1.0.0", { list: [{ b: 1, a: null }], text: "x" }),
		);
		expect(text).toContain(
			'"list": [\n\t\t\t{\n\t\t\t\t"a": null,\n\t\t\t\t"b": 1',
		);
		expect(parseSnapshot(text).api).toEqual({
			list: [{ a: null, b: 1 }],
			text: "x",
		});
	});

	it("refuses each malformed shape of a snapshot", () => {
		for (const text of [
			"1",
			"null",
			"[]",
			'{"version":"1.0.0","api":{}}',
			'{"id":"x","api":{}}',
			'{"id":"x","version":"1.0.0"}',
			'{"id":"x","version":"1.0.0","api":null}',
		]) {
			expect(() => parseSnapshot(text), text).toThrow(
				/not a plugin API snapshot/,
			);
		}
	});

	it("lists two to five changes without a summary", () => {
		const head = snapshot("1.2.0", {
			...base.api,
			events: { saved: "event", a: "event", b: "event" },
		});
		expect(checkApiVersion(base, head).message).toBe(
			"builtin:test: the public API changed (2 changes: events.a added, events.b added) and needs at least 1.3.0; found 1.2.0",
		);
	});
});

describe("the order of a union's members", () => {
	const written =
		'(status: "open" | "done", at?: (string | null)[]) => { by: B | A<"y" | "x">; }';
	const same =
		'(status: "done" | "open", at?: (null | string)[]) => { by: A<"x" | "y"> | B; }';

	it("is the same in the canonical form, and nothing else is changed", () => {
		expect(canonicalType(written)).toBe(same);
		expect(canonicalType(same)).toBe(same);
		expect(canonicalType("Promise<{ a: string; }>")).toBe(
			"Promise<{ a: string; }>",
		);
	});

	const exporting = (type: string) =>
		snapshot("1.2.0", { exports: { server: { set: type }, client: {} } });

	it("is no change of the API", () => {
		expect(checkApiVersion(exporting(written), exporting(same)).ok).toBe(true);
		expect(
			checkApiVersion(exporting(written), exporting("() => void")).required,
		).toBe("major");
	});

	it("does not make a committed snapshot out of date", () => {
		const text = formatSnapshot(exporting(written));
		expect(isCurrentSnapshot(text, exporting(written))).toBe(true);
		expect(isCurrentSnapshot(text, exporting(same))).toBe(true);
		expect(isCurrentSnapshot(text, exporting("() => void"))).toBe(false);
		expect(isCurrentSnapshot(undefined, exporting(same))).toBe(false);
		expect(isCurrentSnapshot("{", exporting(same))).toBe(false);
	});
});
