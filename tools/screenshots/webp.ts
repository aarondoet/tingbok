import type { Browser } from "@playwright/test";

/**
 * Converts PNG bytes to WebP with the browser's own encoder (a canvas), so no image library is
 * needed. `quality` is 0 to 1.
 */
export async function pngToWebp(
	browser: Browser,
	png: Uint8Array,
	quality = 0.92,
): Promise<Buffer> {
	const context = await browser.newContext();
	try {
		const page = await context.newPage();
		const dataUrl = await page.evaluate(
			async ({ base64, quality }) => {
				const image = new Image();
				image.src = `data:image/png;base64,${base64}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				canvas.getContext("2d")!.drawImage(image, 0, 0);
				return canvas.toDataURL("image/webp", quality);
			},
			{ base64: Buffer.from(png).toString("base64"), quality },
		);
		if (!dataUrl.startsWith("data:image/webp")) {
			throw new Error("The browser cannot encode WebP");
		}
		return Buffer.from(dataUrl.split(",")[1]!, "base64");
	} finally {
		await context.close();
	}
}
