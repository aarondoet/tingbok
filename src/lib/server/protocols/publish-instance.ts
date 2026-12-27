/*
 * The publishing dependencies of this instance (P7-4): the database, the hook engine, the storage,
 * the PDF pool and the lint of the core syntax, resolved when a request or a job runs.
 */
import { displayOf } from "#lib/editor/preview/display.ts";
import { lintDirectoryFrom } from "../../plugin-runtime/directory.ts";
import { lintOccurrencesFrom } from "../../plugin-runtime/occurrences.ts";
import { loadPolicy } from "../permissions/index.ts";
import { sameDateProtocols } from "../protocol-access/access.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { listAttachments } from "../attachments/index.ts";
import { db } from "../db/index.ts";
import { instanceIndexerDeps } from "../indexer/index.ts";
import { attachmentSource } from "../pdf/attachment-source.ts";
import { pdfPool } from "../pdf/index.ts";
import { dateTextOf } from "./list.ts";
import { protocolLintOptions } from "./lint-options.ts";
import { extraExportPage, renderExport } from "../pdf/render.ts";
import { resolveTemplate } from "../pdf/templates.ts";
import { config } from "../startup.ts";
import { storage } from "../storage/index.ts";
import type { PublishDeps } from "./publish.ts";

/** The deps of a publish; `locale` is the language of the generated PDFs (the request's). */
export async function instancePublishDeps(
	locale: string,
): Promise<PublishDeps> {
	const database = db();
	const clock = () => Temporal.Now.instant();
	return {
		database,
		hooks: hookEngine.core,
		indexer: await instanceIndexerDeps(),
		stored: {
			database,
			storage: storage(),
			pendingGraceSeconds: config().storage.pendingGraceSeconds,
			clock,
		},
		parseOptions: liveSyntaxRegistry().parseOptions,
		clock,
		async lint(text, protocolId) {
			const options = await protocolLintOptions(database, protocolId, {
				locale,
				directory: await lintDirectoryFrom((point, payload) =>
					hookEngine.core.run(point, payload),
				),
				attachments: await listAttachments(database, protocolId, {
					internal: true,
				}),
				items: {
					...(await lintOccurrencesFrom(
						(point, payload) => hookEngine.core.run(point, payload),
						protocolId,
						{ kind: "system" },
					)),
					sameDate: await sameDateProtocols(
						database,
						await loadPolicy(),
						{ kind: "system" },
						protocolId,
					),
				},
			});
			return lintRoot(
				parse(text, options.registry.parseOptions),
				text,
				options,
			);
		},
		async renderProtocol({ protocolId, text, version }) {
			const row = (await database.query.protocol.findFirst({
				columns: {
					slug: true,
					typeId: true,
					startsAtLocal: true,
					dateOnly: true,
				},
				with: { type: { columns: { id: true, name: true, shortName: true } } },
				where: { id: protocolId },
			}))!;
			const date = dateTextOf(row);
			const zone = await getTimezone({ protocol: { id: protocolId } });
			const { template, version: templateVersion } = await resolveTemplate(
				database,
				storage(),
				row.typeId,
			);
			const registry = liveSyntaxRegistry();
			const rendered = await renderExport({
				text,
				version,
				protocol: {
					id: protocolId,
					title: `${row.type.name} ${date}`,
					date,
					status: "published",
				},
				type: row.type,
				template,
				parseOptions: registry.parseOptions,
				display: displayOf(registry, {
					locale,
					timeZone: zone,
					inApp: false,
				}),
				attachments: attachmentSource(database, storage(), protocolId),
				hooks: hookEngine.core,
				generatedAt: clock()
					.toZonedDateTimeISO(zone)
					.toPlainDateTime()
					.toString({ smallestUnit: "minute" })
					.replace("T", " "),
				lang: locale,
			});
			return { bytes: await pdfPool().render(rendered), templateVersion };
		},
		async renderExtra({ protocolId, html }) {
			const row = (await database.query.protocol.findFirst({
				columns: { slug: true, typeId: true },
				where: { id: protocolId },
			}))!;
			const { template, version } = await resolveTemplate(
				database,
				storage(),
				row.typeId,
			);
			return {
				bytes: await pdfPool().render(
					extraExportPage(html, template, locale, row.slug),
				),
				templateVersion: version,
			};
		},
	};
}
