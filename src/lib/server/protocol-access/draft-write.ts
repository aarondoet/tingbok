/*
 * A plugin's change of a protocol's whole text (`ctx.protocols.edit`): the change works on a draft (the SDK's
 * operations on this app's parser), and the lines it changed are written through the plugins' write path. The
 * draft shows internal parts and can change the agenda, so a user needs the right to read them and is held by a
 * locked agenda. A block in a place where it may not stand is refused, unless the text already had it there.
 */
import { type ProtocolDraft, ProtocolDraftError } from "@tingbok/plugin-sdk";
import { createProtocolDraft } from "@tingbok/plugin-sdk/runtime";
import { draftEngine } from "#lib/syntax/draft.ts";
import {
	type NestingNode,
	NestingRefusedError,
	nestingViolations,
	newViolation,
} from "#lib/syntax/nesting.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Actor } from "../permissions/types.ts";
import { replaceLines } from "./line-edit.ts";
import { type ProtocolWriteDeps, writeProtocol } from "./protocol-write.ts";

/** The text `change` makes of `source`; a refused call ends with the typed error of its problem. */
function draftedText(
	source: string,
	change: (draft: ProtocolDraft) => void,
	registry: SyntaxRegistry,
): string {
	const draft = createProtocolDraft(draftEngine(registry), source);
	try {
		change(draft);
	} catch (caught) {
		if (caught instanceof ProtocolDraftError) raise(caught.code);
		throw caught;
	}
	const violationsOf = (text: string) =>
		nestingViolations(
			parse(text, registry.parseOptions).children as unknown as NestingNode[],
			registry,
		);
	const refused = newViolation(violationsOf(source), violationsOf(draft.text));
	if (refused !== undefined) {
		throw new NestingRefusedError(refused.inner, refused.outer);
	}
	return draft.text;
}

export function editProtocol(
	deps: ProtocolWriteDeps,
	protocolId: string,
	change: (draft: ProtocolDraft) => void,
	actor: Actor,
): Promise<{ changed: boolean }> {
	return writeProtocol(
		deps,
		protocolId,
		actor,
		(text, registry) => {
			const source = text.toString();
			const after = draftedText(source, change, registry);
			if (after !== source) replaceLines(text, after);
		},
		{ readsInternal: true, agenda: true },
	);
}
