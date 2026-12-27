/*
 * The live preview of the template editor: a fixed sample protocol rendered through the template being
 * edited. It reads no protocol, so it needs no confidentiality check; the result is the page that
 * Chromium would print (the editor shows it in a sandboxed frame).
 */
import { displayOf } from "#lib/editor/preview/display.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import type { Database } from "../db/client.ts";
import type { CoreHooks } from "../hook-points.ts";
import { checkTemplate, renderExport, type PdfTemplate } from "./render.ts";
import type { Storage } from "../storage/types.ts";
import { assetUrls } from "./templates.ts";

/** Public and internal text with an agenda, a decision-like block and an internal part. */
export const SAMPLE_TEXT = `---
title: Sample protocol
---

Welcome and apologies.

## Budget

The treasurer reported on the budget for the next year.

- Income is stable
- Costs rise by 3 %
- [x] Order the new printer

\`\`\`internal
---
title: Personnel
---
Details about a personnel matter.
\`\`\`

## Any other business

![Logo](logo.png)

Nothing further.
`;

export type PreviewResult =
	| { ok: true; html: string }
	| {
			ok: false;
			part: "html" | "header" | "footer" | "render";
			message: string;
	  };

/** Renders the sample with the texts; a template error is a result, not an exception. */
export async function previewTemplate(input: {
	database: Database;
	storage: Storage;
	hooks: CoreHooks;
	templateId: string;
	texts: Pick<PdfTemplate, "html" | "css" | "header" | "footer">;
	generatedAt: string;
	lang: string;
	timeZone: string;
}): Promise<PreviewResult> {
	const problem = checkTemplate(input.texts);
	if (problem) return { ok: false, ...problem };
	const row = await input.database.query.pdfTemplateVersion.findFirst({
		where: { templateId: input.templateId },
		orderBy: { version: "desc" },
		with: { assets: { with: { file: true } } },
	});
	const assets = await assetUrls(input.storage, row?.assets ?? []);
	try {
		const { html, header, footer } = await renderExport({
			text: SAMPLE_TEXT,
			version: "internal",
			protocol: {
				id: "sample",
				title: "Sample 2026-01-15",
				date: "2026-01-15",
				status: "draft",
			},
			type: { id: "sample", name: "Sample", shortName: "SMP" },
			template: { ...input.texts, assets },
			display: displayOf(createSyntaxRegistry([]), {
				locale: input.lang,
				timeZone: input.timeZone,
				inApp: false,
			}),
			attachments: { read: async () => undefined },
			hooks: input.hooks,
			generatedAt: input.generatedAt,
			lang: input.lang,
		});
		return {
			ok: true,
			html: html.replace(
				"</body>",
				`<div class="preview-header">${header}</div><div class="preview-footer">${footer}</div></body>`,
			),
		};
	} catch (error) {
		return { ok: false, part: "render", message: (error as Error).message };
	}
}
