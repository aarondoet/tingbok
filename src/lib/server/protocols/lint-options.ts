/*
 * The lint options of one protocol as the server runs them (P4-19): the core registry, the protocol's
 * meeting type with its front-matter schema, the date, status and plugin settings the rules read, and
 * the locale, people directory and attachments the caller supplies. Publishing and the diagnostics API
 * share it, so both lint a protocol the same way.
 */
import type { LintItems } from "../../plugin-runtime/occurrences.ts";
import { lintSettingsOf } from "../../plugin-runtime/lint-settings.ts";
import { liveSyntaxRegistry } from "../../plugin-runtime/syntax.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { dateOf } from "../protocol-access/access.ts";
import type { Database } from "../db/client.ts";
import { claimsBeyondDeclared } from "#lib/syntax/frontmatter.ts";
import { frontMatterSchemas, runningClaims } from "../front-matter/index.ts";

/** What the caller supplies: who reads the diagnostics, the people and IDs they may see, and the attachments. */
export type ProtocolLintInput = {
	locale: string;
	directory: LintOptions["context"]["directory"];
	attachments: LintOptions["context"]["attachments"];
	items: LintItems;
};

/** The options of a lint run on the protocol's text, with the instance's registry (core and the running plugins) and rules. */
export async function protocolLintOptions(
	database: Database,
	protocolId: string,
	input: ProtocolLintInput,
): Promise<LintOptions> {
	const row = (await database.query.protocol.findFirst({
		columns: {
			id: true,
			slug: true,
			typeId: true,
			status: true,
			startsAtLocal: true,
			dateOnly: true,
			draftedAt: true,
		},
		with: { type: { columns: { shortName: true, fields: true } } },
		where: { id: protocolId },
	}))!;
	// The front matter is checked against the protocol's meeting type, the same check the editors run.
	const meetingType = {
		short: row.type.shortName,
		fields: row.type.fields,
	};
	return {
		registry: liveSyntaxRegistry(),
		meetingType,
		claims: claimsBeyondDeclared(runningClaims(), meetingType),
		schema: await frontMatterSchemas().schemaFor(meetingType.short),
		context: {
			locale: input.locale,
			timeZone: await getTimezone({ protocol: { id: protocolId } }),
			directory: input.directory,
			attendees: [],
			...input.items,
			attachments: input.attachments,
			now: Temporal.Now.instant(),
			...(row.draftedAt === null ? {} : { draftedAt: row.draftedAt }),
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
	};
}
