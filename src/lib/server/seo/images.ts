/*
 * Reading and converting the images of the sharing settings (§10.9) with sharp: the share image is
 * checked (PNG or JPEG, big enough), the favicon (an SVG, which is sanitised first, or a square PNG of
 * at least 512 px) becomes PNG icons of 32, 180 and 192 px.
 */
import sharp from "sharp";
import {
	ICON_SIZES,
	MAX_IMAGE_BYTES,
	MIN_FAVICON_SIDE,
	MIN_SHARE_IMAGE_SIDE,
	type IconSize,
} from "#lib/seo/settings.ts";
import { sanitizeSvg, SvgRejectedError } from "./svg.ts";

export type ImageRefusal =
	| "too-large"
	| "not-an-image"
	| "wrong-type"
	| "too-small"
	| "not-square"
	| "svg-rejected";

export class ImageRefusedError extends Error {
	override name = "ImageRefusedError";
	constructor(readonly reason: ImageRefusal) {
		super(`The image was refused: ${reason}`);
	}
}

async function metadataOf(bytes: Uint8Array) {
	try {
		return await sharp(bytes).metadata();
	} catch {
		throw new ImageRefusedError("not-an-image");
	}
}

function checkSize(bytes: Uint8Array): void {
	if (bytes.byteLength > MAX_IMAGE_BYTES)
		throw new ImageRefusedError("too-large");
}

export type ShareImageInfo = {
	mime: "image/png" | "image/jpeg";
	ext: "png" | "jpg";
	width: number;
	height: number;
};

/** The share image: PNG or JPEG, at most 5 MB, at least 200×200 px. */
export async function inspectShareImage(
	bytes: Uint8Array,
): Promise<ShareImageInfo> {
	checkSize(bytes);
	const { format, width, height } = await metadataOf(bytes);
	if (format !== "png" && format !== "jpeg")
		throw new ImageRefusedError("wrong-type");
	if (
		!width ||
		!height ||
		width < MIN_SHARE_IMAGE_SIDE ||
		height < MIN_SHARE_IMAGE_SIDE
	) {
		throw new ImageRefusedError("too-small");
	}
	return format === "png"
		? { mime: "image/png", ext: "png", width, height }
		: { mime: "image/jpeg", ext: "jpg", width, height };
}

export type FaviconSource = {
	kind: "svg" | "png";
	mime: "image/svg+xml" | "image/png";
	/** The bytes to store: the sanitised SVG, or the PNG as uploaded. */
	bytes: Uint8Array;
	icons: Record<IconSize, Uint8Array>;
};

async function render(
	bytes: Uint8Array,
	size: number,
	svg: boolean,
): Promise<Uint8Array> {
	return sharp(bytes, svg ? { density: 384 } : undefined)
		.resize(size, size, {
			fit: "contain",
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		})
		.png()
		.toBuffer();
}

/** Checks the favicon and makes its icons. An SVG is sanitised; one that cannot be is refused. */
export async function prepareFavicon(
	bytes: Uint8Array,
): Promise<FaviconSource> {
	checkSize(bytes);
	const text = new TextDecoder().decode(bytes);
	const isSvg = /<svg[\s>]/i.test(text.slice(0, 4096));
	let source: Uint8Array;
	if (isSvg) {
		try {
			source = new TextEncoder().encode(sanitizeSvg(text));
		} catch (error) {
			if (error instanceof SvgRejectedError)
				throw new ImageRefusedError("svg-rejected");
			throw error;
		}
		// A drawing has both sizes or neither, so the width says whether it has any.
		const { width } = await metadataOf(source);
		if (!width) throw new ImageRefusedError("not-an-image");
	} else {
		source = bytes;
		const { format, width, height } = await metadataOf(bytes);
		if (format !== "png") throw new ImageRefusedError("wrong-type");
		if (width !== height) throw new ImageRefusedError("not-square");
		if (width! < MIN_FAVICON_SIDE) throw new ImageRefusedError("too-small");
	}
	const icons = {} as Record<IconSize, Uint8Array>;
	for (const size of ICON_SIZES)
		icons[size] = await render(source, size, isSvg);
	return {
		kind: isSvg ? "svg" : "png",
		mime: isSvg ? "image/svg+xml" : "image/png",
		bytes: source,
		icons,
	};
}
