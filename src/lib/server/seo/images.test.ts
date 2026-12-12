import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
	ImageRefusedError,
	inspectShareImage,
	prepareFavicon,
} from "./images.ts";

const png = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 4, background: "#2563eb" } })
		.png()
		.toBuffer();
const jpeg = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: "#2563eb" } })
		.jpeg()
		.toBuffer();
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" fill="#2563eb"/><script>alert(1)</script></svg>`;
const text = (value: string) => new TextEncoder().encode(value);

async function refusal(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		if (error instanceof ImageRefusedError) return error.reason;
		throw error;
	}
	throw new Error("not refused");
}

describe("the share image", () => {
	it("accepts a PNG and a JPEG and reports their size", async () => {
		expect(await inspectShareImage(await png(1200, 630))).toEqual({
			mime: "image/png",
			ext: "png",
			width: 1200,
			height: 630,
		});
		expect(await inspectShareImage(await jpeg(400, 300))).toMatchObject({
			mime: "image/jpeg",
			ext: "jpg",
		});
	});

	it("refuses a small image, another format, text and a large file", async () => {
		expect(await refusal(inspectShareImage(await png(100, 400)))).toBe(
			"too-small",
		);
		expect(
			await refusal(
				inspectShareImage(
					await sharp({
						create: {
							width: 300,
							height: 300,
							channels: 3,
							background: "#fff",
						},
					})
						.webp()
						.toBuffer(),
				),
			),
		).toBe("wrong-type");
		expect(await refusal(inspectShareImage(text("not an image")))).toBe(
			"not-an-image",
		);
		expect(
			await refusal(inspectShareImage(new Uint8Array(5 * 1024 * 1024 + 1))),
		).toBe("too-large");
	});
});

describe("the favicon", () => {
	it("sanitises an SVG and makes PNG icons of the exact sizes", async () => {
		const result = await prepareFavicon(text(svg));
		expect(result.kind).toBe("svg");
		expect(new TextDecoder().decode(result.bytes)).not.toContain("script");
		for (const size of [32, 180, 192] as const) {
			const meta = await sharp(result.icons[size]).metadata();
			expect([meta.format, meta.width, meta.height]).toEqual([
				"png",
				size,
				size,
			]);
		}
	});

	it("accepts a square PNG of at least 512 px", async () => {
		const result = await prepareFavicon(await png(512, 512));
		expect(result.kind).toBe("png");
		expect((await sharp(result.icons[180]).metadata()).width).toBe(180);
	});

	it("refuses a small or non-square PNG, other formats, an SVG with a DOCTYPE and junk", async () => {
		expect(await refusal(prepareFavicon(await png(256, 256)))).toBe(
			"too-small",
		);
		expect(await refusal(prepareFavicon(await png(600, 512)))).toBe(
			"not-square",
		);
		expect(await refusal(prepareFavicon(await jpeg(600, 600)))).toBe(
			"wrong-type",
		);
		expect(
			await refusal(prepareFavicon(text(`<!DOCTYPE svg><svg></svg>`))),
		).toBe("svg-rejected");
		expect(await refusal(prepareFavicon(text("junk")))).toBe("not-an-image");
		expect(
			await refusal(prepareFavicon(new Uint8Array(5 * 1024 * 1024 + 1))),
		).toBe("too-large");
	});
});

describe("the favicon edge cases", () => {
	it("refuses an SVG with no size and passes on unexpected errors", async () => {
		expect(
			await refusal(
				prepareFavicon(text(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)),
			),
		).toBe("not-an-image");
	});

	it("rethrows an error that is not a rejection", async () => {
		vi.resetModules();
		vi.doMock("./svg.ts", async (original) => ({
			...(await original<typeof import("./svg.ts")>()),
			sanitizeSvg: () => {
				throw new TypeError("boom");
			},
		}));
		const images = await import("./images.ts");
		await expect(images.prepareFavicon(text(svg))).rejects.toThrow("boom");
		vi.doUnmock("./svg.ts");
	});
});
