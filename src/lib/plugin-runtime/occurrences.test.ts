import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../server/log.ts";
import { lintOccurrencesFrom } from "./occurrences.ts";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("what the plugins know for the lint", () => {
	it("joins the namespaces and occurrences of every provider", async () => {
		const occurrence = { id: "T-1", protocolId: "a", status: "open" };
		const answers = vi.fn(async () => [
			{
				owner: "builtin:todos",
				value: { namespace: "T", occurrences: [occurrence] },
			},
			{
				owner: "builtin:motions",
				value: { namespace: "M", occurrences: [] },
			},
		]);
		const actor = { kind: "user", id: "u" } as const;
		await expect(lintOccurrencesFrom(answers, "p", actor)).resolves.toEqual({
			data: {},
			knownNamespaces: ["T", "M"],
			earlierOccurrences: [occurrence],
		});
		expect(answers).toHaveBeenCalledWith("lint.occurrences", {
			protocolId: "p",
			actor,
		});
	});

	it("keeps the data of each plugin under its ID, also of one without a namespace", async () => {
		const answers = async () => [
			{
				owner: "builtin:motions",
				value: { namespace: "M", occurrences: [], data: { categories: [] } },
			},
			{ owner: "acme:style", value: { data: { words: ["asap"] } } },
		];
		await expect(
			lintOccurrencesFrom(answers, "p", { kind: "system" }),
		).resolves.toEqual({
			data: {
				"acme:style": { words: ["asap"] },
				"builtin:motions": { categories: [] },
			},
			knownNamespaces: ["M"],
			earlierOccurrences: [],
		});
	});

	it("leaves out data that is not JSON, and says whose it is", async () => {
		const error = vi.spyOn(logger, "error").mockImplementation(() => {});
		const loop: Record<string, unknown> = {};
		loop.self = loop;
		const answers = async () => [
			{ owner: "acme:loop", value: { data: loop } },
			{ owner: "acme:function", value: { data: () => 1 } },
			{ owner: "acme:fine", value: { data: 0 } },
		];
		const { data } = await lintOccurrencesFrom(answers, "p", {
			kind: "system",
		});
		expect(data).toEqual({ "acme:fine": 0 });
		expect(error.mock.calls.map(([fields]) => fields)).toMatchObject([
			{ plugin: "acme:loop" },
			{ plugin: "acme:function" },
		]);
	});
});
