import { expect, it } from "vitest";
import { Temporal } from "./index.ts";
import { loadPolyfill, pickTemporal } from "./pick.ts";

// The accessor runs in browsers too: the native Temporal is used, and the polyfill loads there
// when a browser has none.
it("uses the browser's native Temporal", () => {
	expect(Temporal).toBe(globalThis.Temporal);
});

it("loads the polyfill in a browser without Temporal", async () => {
	const Polyfill = await pickTemporal(undefined, loadPolyfill);
	expect(
		Polyfill.PlainDate.from("2026-10-25").add({ days: 1 }).toString(),
	).toBe("2026-10-26");
});
