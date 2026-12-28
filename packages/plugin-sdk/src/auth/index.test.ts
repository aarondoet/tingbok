import { expect, it } from "vitest";
import { confirmPath } from "./index.ts";

it("leads to the page for signing in again, and back", () => {
	expect(confirmPath("/p/board/2026-12-01?x=1#sign")).toBe(
		"/confirm?redirect=%2Fp%2Fboard%2F2026-12-01%3Fx%3D1%23sign",
	);
});
