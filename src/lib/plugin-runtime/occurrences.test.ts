import { describe, expect, it, vi } from "vitest";
import { lintOccurrencesFrom } from "./occurrences.ts";

describe("the lint's occurrences", () => {
	it("joins the namespaces and occurrences of every provider", async () => {
		const occurrence = { id: "T-1", protocolId: "a", status: "open" };
		const run = vi.fn(async () => [
			{ namespace: "T", occurrences: [occurrence] },
			{ namespace: "M", occurrences: [] },
		]);
		const actor = { kind: "user", id: "u" } as const;
		await expect(lintOccurrencesFrom(run, "p", actor)).resolves.toEqual({
			knownNamespaces: ["T", "M"],
			earlierOccurrences: [occurrence],
		});
		expect(run).toHaveBeenCalledWith("lint.occurrences", {
			protocolId: "p",
			actor,
		});
	});

	it("passes on the data of the motion rules from the provider that has it", async () => {
		const motions = { categories: [] };
		const run = vi.fn(async () => [
			{ namespace: "T", occurrences: [] },
			{ namespace: "M", occurrences: [], motions },
		]);
		await expect(
			lintOccurrencesFrom(run as never, "p", { kind: "system" }),
		).resolves.toMatchObject({ motions });
	});
});
