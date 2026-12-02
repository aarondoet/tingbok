import { expect, it } from "vitest";
import { Temporal } from "./index.ts";

it("exports the runtime's native Temporal on Node 26", () => {
	expect(Temporal).toBe(globalThis.Temporal);
});

it("is usable as a value and its types as types", () => {
	const date: Temporal.PlainDate = Temporal.PlainDate.from("2026-10-25");
	expect(date.dayOfWeek).toBe(7);
});
