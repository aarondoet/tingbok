/*
 * What the client and the server both know about the search-engine and sharing settings (§10.9):
 * the stored `seo` instance setting and its limits. Pure and isomorphic.
 */
import * as v from "valibot";

export const MAX_SITE_NAME = 80;
export const MAX_DESCRIPTION = 300;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MIN_SHARE_IMAGE_SIDE = 200;
export const MIN_FAVICON_SIDE = 512;
/** The sizes of the generated PNG icons: the browser tab, `apple-touch-icon` and the manifest size. */
export const ICON_SIZES = [32, 180, 192] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** A text per locale (a BCP 47 tag), each at most `MAX_DESCRIPTION` characters. */
export const LocalizedString = v.record(
	v.pipe(v.string(), v.minLength(2), v.maxLength(35)),
	v.pipe(v.string(), v.maxLength(MAX_DESCRIPTION)),
);
export type LocalizedString = v.InferOutput<typeof LocalizedString>;

const FileId = v.pipe(v.string(), v.uuid());
const Hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/));

/** The share image: a `stored_file` and the facts the head needs, so a page never reads the file. */
export const ShareImage = v.object({
	fileId: FileId,
	/** The first 16 hex digits of the SHA-256, in the public URL. */
	hash: Hash,
	ext: v.picklist(["png", "jpg"]),
	width: v.pipe(v.number(), v.integer(), v.minValue(MIN_SHARE_IMAGE_SIDE)),
	height: v.pipe(v.number(), v.integer(), v.minValue(MIN_SHARE_IMAGE_SIDE)),
});
export type ShareImage = v.InferOutput<typeof ShareImage>;

/** The favicon: the uploaded file and the generated PNGs, each a `stored_file`. */
export const Favicon = v.object({
	kind: v.picklist(["svg", "png"]),
	hash: Hash,
	/** The sanitised SVG or the uploaded PNG. */
	fileId: FileId,
	icons: v.object({
		"32": FileId,
		"180": FileId,
		"192": FileId,
	}),
});
export type Favicon = v.InferOutput<typeof Favicon>;

export const SeoSettings = v.object({
	siteName: v.pipe(
		v.string(),
		v.trim(),
		v.minLength(1),
		v.maxLength(MAX_SITE_NAME),
	),
	description: v.optional(LocalizedString),
	image: v.optional(ShareImage),
	imageAlt: v.optional(LocalizedString),
	favicon: v.optional(Favicon),
});
export type SeoSettings = v.InferOutput<typeof SeoSettings>;

export const DEFAULT_SEO_SETTINGS: SeoSettings = { siteName: "Tingbok" };

/** The bundled share image and its size, used while none is set. */
export const DEFAULT_SHARE_IMAGE = {
	path: "/og-default.png",
	width: 1200,
	height: 630,
} as const;

/** The bundled icon, used while no favicon is set. */
export const DEFAULT_FAVICON_PATH = "/favicon.svg";

/** The text of a localised string for a locale: the exact tag, else its language, else undefined. */
export function localized(
	value: LocalizedString | undefined,
	locale: string,
): string | undefined {
	if (!value) return undefined;
	const exact = value[locale];
	if (exact) return exact;
	const language = locale.split("-")[0]!;
	return value[language] || undefined;
}
