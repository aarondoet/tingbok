import {
	defineServer,
	type RouteContext,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	ConversionLimitError,
	type Convert,
	createConverter,
} from "./convert.ts";
import { type Format, FORMATS, MEDIA_TYPES } from "./formats.ts";
import { m } from "./i18n.gen.js";
import manifest from "./manifest.ts";

/** The downloads per minute of one user, or of one address without a sign-in. */
const PER_MINUTE = 30;

const versionInput = v.object({
	version: v.optional(v.picklist(["public", "internal"])),
});

/** An answer without a file: a sentence for the person who followed the link. */
const sentence = (
	status: number,
	text: string,
	headers: Record<string, string> = {},
): Response =>
	new Response(`${text}\n`, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
			...headers,
		},
	});

/** The header that names a download: an ASCII name for old clients, and the full one (RFC 6266). */
function attachment(filename: string): string {
	const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
	const full = encodeURIComponent(filename).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${full}`;
}

/** The page of a protocol or of one block, for whoever asks; nothing when they may not know of it. */
async function pageOf(
	ctx: ServerContext,
	slug: string,
	options: Omit<
		Parameters<ServerContext["protocols"]["exportHtml"]>[0],
		"protocolId"
	>,
) {
	const protocol = await ctx.protocols.getBySlug(slug);
	return (
		protocol &&
		ctx.protocols.exportHtml({ protocolId: protocol.id, ...options })
	);
}

/** Answers a download: the file, or why there is none. */
async function download(
	ctx: ServerContext,
	convert: Convert,
	format: Format,
	version: "public" | "internal" | undefined,
	{ actor, clientAddress, params, locale }: RouteContext,
): Promise<Response> {
	const { allowed, retryAfterSeconds } = await ctx.rateLimit.consume({
		key: `download:${actor.id ?? clientAddress}`,
		limit: PER_MINUTE,
		windowSeconds: 60,
	});
	if (!allowed) {
		return sentence(429, m.too_many({}, { locale }), {
			"retry-after": String(retryAfterSeconds),
		});
	}

	const slug = params["slug"]!;
	const page = await pageOf(ctx, slug, {
		version,
		blockRef: params["ref"],
		locale,
	});
	if (page === undefined) return sentence(404, m.not_found({}, { locale }));

	let bytes: Uint8Array;
	try {
		bytes = await convert(page.html, format);
	} catch (error) {
		if (!(error instanceof ConversionLimitError)) throw error;
		ctx.logger.warn(
			{ err: error, slug, format },
			"A protocol could not be converted within the limits",
		);
		return sentence(504, m.too_large({}, { locale }));
	}
	return new Response(bytes as BodyInit, {
		headers: {
			"content-type": MEDIA_TYPES[format],
			"content-length": String(bytes.byteLength),
			"content-disposition": attachment(page.filename.replace(/html$/, format)),
			"x-content-type-options": "nosniff",
			// What an address answers depends on who asks, and in which language.
			"cache-control": "private, no-cache",
		},
	});
}

export default defineServer({
	manifest,
	actions: {},
	setup: (ctx) => {
		const convert = createConverter({
			program: ctx.binaries.path("pandoc"),
		});
		for (const format of FORMATS) {
			ctx.routes.add({
				method: "GET",
				path: `/protocols/:slug/export.${format}`,
				auth: "public",
				input: versionInput,
				handler: ({ version }, route) =>
					download(ctx, convert, format, version, route),
			});
			// A block has a public version only, like its PDF.
			ctx.routes.add({
				method: "GET",
				path: `/protocols/:slug/blocks/:ref/export.${format}`,
				auth: "public",
				handler: (_input, route) =>
					download(ctx, convert, format, "public", route),
			});
		}
	},
});
