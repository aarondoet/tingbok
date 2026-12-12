import type { Browser } from "@playwright/test";

/**
 * Converts PNG bytes to WebP with the browser's own encoder (a canvas), so no image library is
 * needed. `quality` is 0 to 1.
 */
export async function pngToWebp(
	browser: Browser,
	png: Uint8Array,
	{
		quality = 0.92,
		margin,
	}: {
		quality?: number;
		/** Device pixels of `color` to add on every side. */
		margin?: { size: number; color: string };
	} = {},
): Promise<Buffer> {
	const context = await browser.newContext();
	try {
		const page = await context.newPage();
		const dataUrl = await page.evaluate(
			async ({ base64, quality, margin }) => {
				const image = new Image();
				image.src = `data:image/png;base64,${base64}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				const size = margin?.size ?? 0;
				canvas.width = image.naturalWidth + 2 * size;
				canvas.height = image.naturalHeight + 2 * size;
				const context = canvas.getContext("2d")!;
				if (margin) {
					context.fillStyle = margin.color;
					context.fillRect(0, 0, canvas.width, canvas.height);
				}
				context.drawImage(image, size, size);
				return canvas.toDataURL("image/webp", quality);
			},
			{ base64: Buffer.from(png).toString("base64"), quality, margin },
		);
		if (!dataUrl.startsWith("data:image/webp")) {
			throw new Error("The browser cannot encode WebP");
		}
		return Buffer.from(dataUrl.split(",")[1]!, "base64");
	} finally {
		await context.close();
	}
}
