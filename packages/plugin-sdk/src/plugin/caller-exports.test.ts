import { describe, expect, it, vi } from "vitest";
import { exportsFor, exportsSeenBy } from "./exports.ts";
import type { PluginId } from "./id.ts";

const ANA = "builtin:calendar" as PluginId;
const MAIL = "builtin:mail" as PluginId;

describe("exportsFor", () => {
	it("builds one view per consumer and keeps it", () => {
		const factory = vi.fn((caller: PluginId) => ({ caller }));
		const stored = exportsFor(factory);
		const first = exportsSeenBy(stored, MAIL) as { caller: PluginId };
		expect(first.caller).toBe(MAIL);
		expect(exportsSeenBy(stored, MAIL)).toBe(first);
		expect((exportsSeenBy(stored, ANA) as { caller: PluginId }).caller).toBe(
			ANA,
		);
		expect(factory).toHaveBeenCalledTimes(2);
	});
});

describe("exportsSeenBy", () => {
	it("returns plain exports and absent values unchanged", () => {
		const plain = { listEvents: () => [] };
		expect(exportsSeenBy(plain, MAIL)).toBe(plain);
		expect(exportsSeenBy(undefined, MAIL)).toBeUndefined();
		expect(exportsSeenBy(null, MAIL)).toBeNull();
		expect(exportsSeenBy("text", MAIL)).toBe("text");
	});
});
