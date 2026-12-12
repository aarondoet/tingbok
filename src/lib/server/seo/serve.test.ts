import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { SeoSettings } from "#lib/seo/settings.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import { assetFileId, assetResponse } from "./serve.ts";

const hash = "0123456789abcdef";
const base = { siteName: "", description: {} } as unknown as SeoSettings;
const withFavicon = (kind: "svg" | "png") =>
	({
		...base,
		favicon: { kind, hash, fileId: "svg-file", icons: { "32": "icon-32" } },
	}) as unknown as SeoSettings;

describe("assetFileId", () => {
	it("finds the share image by its hash and extension", () => {
		const settings = {
			...base,
			image: { hash: "abc", ext: "png", fileId: "img" },
		} as unknown as SeoSettings;
		expect(assetFileId(settings, "og-image", "abc.png")).toBe("img");
		expect(assetFileId(settings, "og-image", "abc.jpg")).toBeUndefined();
		expect(assetFileId(base, "og-image", "abc.png")).toBeUndefined();
	});

	it("finds the favicon and its icons", () => {
		expect(assetFileId(base, "icons", `${hash}.svg`)).toBeUndefined();
		expect(assetFileId(withFavicon("svg"), "icons", `${hash}.svg`)).toBe(
			"svg-file",
		);
		expect(assetFileId(withFavicon("png"), "icons", `${hash}.svg`)).toBe(
			undefined,
		);
		expect(assetFileId(withFavicon("svg"), "icons", `${hash}-32.png`)).toBe(
			"icon-32",
		);
		expect(
			assetFileId(withFavicon("svg"), "icons", `${hash}-64.png`),
		).toBeUndefined();
		expect(
			assetFileId(withFavicon("svg"), "icons", `ffffffffffffffff-32.png`),
		).toBeUndefined();
		expect(
			assetFileId(withFavicon("svg"), "icons", "nonsense"),
		).toBeUndefined();
	});
});

describe("assetResponse", () => {
	const row = { storageKey: "k", mime: "image/png", sha256: "s" };
	const deps = (stored: unknown, get: () => Promise<unknown>) =>
		({
			database: {
				query: { storedFile: { findFirst: async () => stored } },
			},
			storage: { get },
		}) as never;

	it("is undefined for a missing row or object and rethrows other errors", async () => {
		expect(
			await assetResponse(
				deps(undefined, async () => 0),
				"f",
			),
		).toBe(undefined);
		expect(
			await assetResponse(
				deps(row, async () => {
					throw new StorageNotFoundError("gone");
				}),
				"f",
			),
		).toBeUndefined();
		await expect(
			assetResponse(
				deps(row, async () => {
					throw new Error("disk");
				}),
				"f",
			),
		).rejects.toThrow("disk");
	});

	it("streams the file with its headers", async () => {
		const response = await assetResponse(
			deps(row, async () => ({
				body: Readable.from([Buffer.from("x")]),
				size: 1,
			})),
			"f",
		);
		expect(response!.headers.get("content-type")).toBe("image/png");
		expect(await response!.text()).toBe("x");
	});
});
