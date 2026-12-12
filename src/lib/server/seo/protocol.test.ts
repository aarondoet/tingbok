import { describe, expect, it, vi } from "vitest";
import {
	downloadRobots,
	indexingOfProtocol,
	indexingOfRow,
	indexingOfSlug,
} from "./protocol.ts";

const row = {
	id: "p1",
	typeId: "t1",
	indexing: "inherit" as const,
	type: { indexing: "noindex" as const },
};
const database = (found: unknown) =>
	({
		query: { protocol: { findFirst: vi.fn(async () => found) } },
	}) as never;
const hooks = (answer?: "index" | "noindex") =>
	({ run: vi.fn(async () => answer) }) as never;

describe("the decision for a protocol", () => {
	it("takes the type's setting over the instance default", async () => {
		await expect(
			indexingOfRow(
				{ hooks: hooks(), instanceNoindex: false },
				row,
				row.type.indexing,
			),
		).resolves.toEqual({ index: false, source: "type" });
	});

	it("is found by id or by slug, and is undefined for none", async () => {
		const deps = (found: unknown) => ({
			database: database(found),
			hooks: hooks("index"),
			instanceNoindex: true,
		});
		await expect(indexingOfProtocol(deps(row), "p1")).resolves.toEqual({
			index: true,
			source: "plugin",
		});
		await expect(indexingOfSlug(deps(row), "s")).resolves.toEqual({
			index: true,
			source: "plugin",
		});
		await expect(indexingOfProtocol(deps(undefined), "x")).resolves.toBe(
			undefined,
		);
		await expect(indexingOfSlug(deps(undefined), "x")).resolves.toBe(undefined);
	});
});

describe("downloadRobots", () => {
	it("gives only an anonymous request the protocol's decision", () => {
		const yes = { index: true, source: "instance" as const };
		expect(downloadRobots(true, yes)).toBe("index, follow");
		expect(downloadRobots(true, { ...yes, index: false })).toBe(
			"noindex, nofollow",
		);
		expect(downloadRobots(false, yes)).toBe("noindex, nofollow");
		expect(downloadRobots(true, undefined)).toBe("noindex, nofollow");
	});
});
