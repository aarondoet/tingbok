import { describe, expect, it, vi } from "vitest";
import {
	PRIVATE_ROBOTS,
	resolveIndexing,
	resolveIndexingWithHook,
	robotsValue,
	type IndexingSetting,
} from "./indexing.ts";

const VALUES: (IndexingSetting | undefined)[] = [
	undefined,
	"inherit",
	"index",
	"noindex",
];

describe("resolveIndexing", () => {
	it("lets the most specific explicit value win (instance × type × protocol)", () => {
		for (const instanceNoindex of [false, true]) {
			for (const type of VALUES) {
				for (const protocol of VALUES) {
					const explicit = (value: IndexingSetting | undefined) =>
						value !== undefined && value !== "inherit";
					const expected = explicit(protocol)
						? { index: protocol === "index", source: "protocol" }
						: explicit(type)
							? { index: type === "index", source: "type" }
							: { index: !instanceNoindex, source: "instance" };
					expect(resolveIndexing({ protocol, type, instanceNoindex })).toEqual(
						expected,
					);
				}
			}
		}
	});
});

describe("resolveIndexingWithHook", () => {
	const page = { kind: "protocol", protocolId: "p", typeId: "t" } as const;
	const levels = { protocol: "noindex", instanceNoindex: false } as const;

	it("keeps the core answer without a plugin answer", async () => {
		const run = vi.fn(async () => undefined);
		await expect(
			resolveIndexingWithHook({ run } as never, page, levels),
		).resolves.toEqual({ index: false, source: "protocol" });
		expect(run).toHaveBeenCalledWith("seo.indexing", {
			page,
			core: { index: false, source: "protocol" },
		});
	});

	it("lets a plugin override in both directions and names it the source", async () => {
		const answer = (value: "index" | "noindex") =>
			({ run: async () => value }) as never;
		await expect(
			resolveIndexingWithHook(answer("index"), page, levels),
		).resolves.toEqual({ index: true, source: "plugin" });
		await expect(
			resolveIndexingWithHook(answer("noindex"), page, {
				instanceNoindex: false,
			}),
		).resolves.toEqual({ index: false, source: "plugin" });
	});
});

describe("robotsValue", () => {
	it("forces noindex, nofollow whatever the head asks", () => {
		expect(
			robotsValue({ index: false }, { follow: true, extra: ["noarchive"] }),
		).toBe("noindex, nofollow");
		expect(PRIVATE_ROBOTS).toBe("noindex, nofollow");
	});

	it("adds the head's directives to an indexable page", () => {
		expect(robotsValue({ index: true })).toBe("index, follow");
		expect(
			robotsValue(
				{ index: true },
				{ follow: false, extra: ["max-snippet:120"] },
			),
		).toBe("index, nofollow, max-snippet:120");
	});
});
