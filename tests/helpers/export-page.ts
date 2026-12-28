/*
 * The page of an export as the app renders it with its own template, for a text without blocks of plugins. Tests of
 * official plugins read it here, because a plugin's files may not import the host's code.
 */
import { displayOf } from "#lib/editor/preview/display.ts";
import type { CoreHooks } from "#lib/server/hook-points.ts";
import { DEFAULT_TEMPLATE } from "#lib/server/pdf/default-template.ts";
import { renderExport } from "#lib/server/pdf/render.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";

export async function exportPage(
	text: string,
	{
		version = "public",
		status = "published",
		images = {},
	}: {
		version?: "public" | "internal";
		status?: "draft" | "published";
		/** The PNG attachments by name. */
		images?: Readonly<Record<string, Uint8Array>>;
	} = {},
): Promise<string> {
	const { html } = await renderExport({
		text,
		version,
		protocol: {
			id: "p1",
			title: "Board 2026-03-02",
			date: "2026-03-02",
			status,
		},
		type: { id: "t1", name: "Board", shortName: "BM" },
		template: DEFAULT_TEMPLATE,
		display: displayOf(createSyntaxRegistry([]), {
			locale: "en",
			timeZone: "UTC",
			inApp: false,
		}),
		attachments: {
			read: async (name) => {
				const bytes = images[name];
				return bytes && { mime: "image/png", bytes, access: "public" };
			},
		},
		hooks: { run: async () => [] } as unknown as CoreHooks,
		generatedAt: "2026-03-03 10:00",
		lang: "en",
	});
	return html;
}
