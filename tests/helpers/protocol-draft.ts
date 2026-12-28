/*
 * The draft of a protocol as `ctx.protocols.edit` gives it in the app, with the whole document format. The testkit
 * reads the text line by line only. Tests of official plugins get it here, because a plugin's files may not import the
 * host's code.
 */
import type { ProtocolDraft } from "@tingbok/plugin-sdk";
import { createProtocolDraft } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { draftEngine } from "#lib/syntax/draft.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";

/** A draft of `text` that knows blocks of these languages, whatever their data. */
export const protocolDraft = (
	text: string,
	langs: readonly string[],
): ProtocolDraft =>
	createProtocolDraft(
		draftEngine(
			createSyntaxRegistry(
				langs.map((lang) => ({
					pluginId: `test:${lang}`,
					contribution: { lang, schema: v.looseObject({}) },
				})),
			),
		),
		text,
	);
