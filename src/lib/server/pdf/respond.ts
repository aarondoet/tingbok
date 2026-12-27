/** The HTTP answer of the export routes, shared by the protocol and the block route. */
import { error } from "@sveltejs/kit";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { displayOf } from "#lib/editor/preview/display.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { dispositionName } from "../attachments/headers.ts";
import { db } from "../db/index.ts";
import { requestPolicy, actorOf } from "../permissions/request.ts";
import { protocolAccessDeps } from "../protocol-access/index.ts";
import { downloadRobotsOf } from "../seo/index.ts";
import { storage } from "../storage/index.ts";
import { attachmentSource } from "./attachment-source.ts";
import { exportProtocolPdf } from "./export.ts";
import { resolveTemplate } from "./templates.ts";
import { pdfPool, PdfTimeoutError } from "./index.ts";

/** Answers a PDF request: the file as a download, or the error the failure maps to. */
export async function pdfResponse(
	locals: App.Locals,
	request: { slug: string; version: string | null; blockRef?: string },
	{ anonymous = false }: { anonymous?: boolean } = {},
): Promise<Response> {
	let file;
	try {
		file = await exportProtocolPdf(
			{
				database: db(),
				access: protocolAccessDeps(),
				policy: await requestPolicy(locals),
				hooks: hookEngine.core,
				storage: storage(),
				pool: pdfPool(),
				attachments: (protocolId) =>
					attachmentSource(db(), storage(), protocolId),
				parseOptions: liveSyntaxRegistry().parseOptions,
				display: (context) => displayOf(liveSyntaxRegistry(), context),
				clock: () => Temporal.Now.instant(),
				template: (typeId) => resolveTemplate(db(), storage(), typeId),
				timeZone: (id) => getTimezone({ protocol: { id } }),
			},
			{
				...request,
				actor: anonymous ? { kind: "anonymous" } : actorOf(locals),
				locale: locals.i18n.locale,
			},
		);
	} catch (caught) {
		if (caught instanceof PdfTimeoutError) error(504);
		throw caught;
	}
	if (file === undefined) error(404);
	return new Response(file.bytes as BodyInit, {
		headers: {
			"content-type": "application/pdf",
			"content-length": String(file.bytes.byteLength),
			"content-disposition": `attachment; ${dispositionName(file.filename)}`,
			"x-content-type-options": "nosniff",
			// Only an anonymous request can be a crawler: it gets the protocol's indexing decision.
			"x-robots-tag": await downloadRobotsOf(
				request.slug,
				anonymous || !locals.user,
			),
			// An anonymous download is the same for everyone; the rest depends on who asks.
			"cache-control": anonymous ? "public, max-age=300" : "private, no-cache",
			// The fallback rendering follows the visitor's language.
			...(anonymous && { vary: "Cookie, Accept-Language" }),
		},
	});
}
