import { describe, expect, it } from "vitest";
import { checkChangeset } from "../../../scripts/release/changeset-check.ts";

describe("checkChangeset", () => {
	it("passes with an added changeset", () => {
		expect(
			checkChangeset([], ["src/a.ts", ".changeset/brave-owls-sing.md"]),
		).toEqual({
			ok: true,
			message: "Changeset: .changeset/brave-owls-sing.md",
		});
	});

	it("passes with the no-changeset label", () => {
		expect(checkChangeset(["docs", "no-changeset"], ["src/a.ts"]).ok).toBe(
			true,
		);
	});

	it("fails without either, explaining what to do", () => {
		const result = checkChangeset(
			["docs"],
			["src/a.ts", ".changeset/README.md", ".changeset/config.json"],
		);
		expect(result.ok).toBe(false);
		expect(result.message).toMatch(/npm run changeset/);
		expect(result.message).toMatch(/no-changeset/);
	});
});
