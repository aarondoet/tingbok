import { Temporal as Polyfill } from "temporal-polyfill";
import { describe, expect, it, vi } from "vitest";
import { loadPolyfill, pickTemporal, type TemporalNamespace } from "./pick.ts";

describe("pickTemporal", () => {
	it("uses the native Temporal and never loads the polyfill when one exists", async () => {
		const load = vi.fn();
		expect(await pickTemporal(globalThis.Temporal, load)).toBe(
			globalThis.Temporal,
		);
		expect(load).not.toHaveBeenCalled();
	});

	it("loads the polyfill when the runtime has no Temporal", async () => {
		const Temporal = await pickTemporal(undefined, loadPolyfill);
		expect(Temporal).toBe(Polyfill as unknown as TemporalNamespace);
		expect(
			Temporal.PlainDate.from("2026-03-29").add({ days: 1 }).toString(),
		).toBe("2026-03-30");
	});
});
