/*
 * The publishing dependencies of this instance (P7-4): the database, the hook engine, the storage,
 * the PDF pool and the lint of the core syntax, resolved when a request or a job runs.
 */
import { lintDirectoryFrom } from "../../plugin-runtime/directory.ts";
import { lintSettingsOf } from "../../plugin-runtime/lint-settings.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { dateOf } from "../protocol-access/access.ts";
import { CORE_REGISTRY } from "#lib/editor/bridge/schema.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { listAttachments } from "../attachments/index.ts";
import { db } from "../db/index.ts";
import { frontMatterSchemas } from "../front-matter/index.ts";
import { instanceIndexerDeps } from "../indexer/index.ts";
import { attachmentSource } from "../pdf/attachment-source.ts";
import { pdfPool } from "../pdf/index.ts";
import { dateTextOf } from "./list.ts";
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
		parseOptions: CORE_REGISTRY.parseOptions,
		clock,
		async lint(text, protocolId) {
			const timeZone = await getTimezone({ protocol: { id: protocolId } });
			const attachments = await listAttachments(database, protocolId, {
				internal: true,
			});
			// The front matter is checked against the protocol's meeting type, the same check the editors run.
			const row = (await database.query.protocol.findFirst({
				columns: {
					id: true,
					slug: true,
					typeId: true,
					status: true,
					startsAtLocal: true,
					dateOnly: true,
				},
				with: { type: { columns: { shortName: true, fields: true } } },
				where: { id: protocolId },
			}))!;
			const meetingType = {
				short: row.type.shortName,
				fields: row.type.fields,
			};
			return lintRoot(parse(text, CORE_REGISTRY.parseOptions), text, {
				registry: CORE_REGISTRY,
				meetingType,
				schema: await frontMatterSchemas().schemaFor(meetingType.short),
				context: {
					locale,
					timeZone,
					directory: await lintDirectoryFrom((point, payload) =>
						hookEngine.core.run(point, payload),
					),
					attendees: [],
					earlierOccurrences: [],
					attachments,
				},
				rules: {
					protocol: {
						id: protocolId,
						date: dateOf(row),
						status: row.status,
					},
					type: { id: row.typeId, shortName: row.type.shortName },
					settings: await lintSettingsOf(row.typeId),
				},
			});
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
				parseOptions: CORE_REGISTRY.parseOptions,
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
