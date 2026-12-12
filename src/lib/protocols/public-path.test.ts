import { expect, it } from "vitest";
import { publicPath } from "./public-path.ts";

it("builds the canonical lower-case address", () => {
	expect(publicPath("BM", "bm-2026-12-01")).toBe("/p/bm/bm-2026-12-01");
});
