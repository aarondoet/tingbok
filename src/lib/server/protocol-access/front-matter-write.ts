/*
 * A plugin's write of one front-matter key (`ctx.protocols.editFrontMatter`). It is the same path a
 * structured edit of the editors takes: the write path of `protocol-write.ts` (the checks, the lock, the
 * append with its author), and the edit runs on the parsed tree through `applyStructuredEdit`.
 */
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
	applyStructuredEdit,
	markRewritten,
	type Edit,
	SYSTEM_ORIGIN,
} from "#lib/syntax/edit.ts";
import { frontMatterEdit } from "#lib/syntax/frontmatter-edit.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	type FrontMatterActor,
	type ProtocolWriteDeps,
	writeProtocol,
} from "./protocol-write.ts";
import type { AppendIn } from "./history.ts";

export type { FrontMatterActor };

/** The new value of a key from its current one; `undefined` removes the key. */
export type FrontMatterChange = (current: unknown) => unknown;

export type FrontMatterWriteDeps = ProtocolWriteDeps;

/** The current value of a key of the leading front matter, or `undefined` when it has none or is malformed. */
function currentValue(yamlSource: string | undefined, key: string): unknown {
	if (yamlSource === undefined) return undefined;
	try {
		return (parseYaml(yamlSource) as Record<string, unknown> | null)?.[key];
	} catch {
		return undefined;
	}
}

/**
 * The edit of one key: an existing front matter takes the structured write, and a protocol without one
 * gets a front matter holding just this key (never for a removal).
 */
function keyEdit(
	yamlSource: string | undefined,
	key: string,
	next: unknown,
): Edit {
	if (yamlSource !== undefined) {
		return frontMatterEdit(0, yamlSource, key, next);
	}
	// A protocol without front matter has no current value, so `next` is set here (an unchanged value returns earlier).
	return (tree) => {
		const node = { type: "yaml", value: stringifyYaml({ [key]: next }) };
		tree.children.unshift(node as never);
		markRewritten([node]);
	};
}

/**
 * Changes one key of a protocol's front matter. Returns whether the text changed; an unchanged value
 * writes nothing. Throws the typed errors of the protocol (not found, forbidden, frozen).
 */
export function editFrontMatter(
	deps: FrontMatterWriteDeps,
	protocolId: string,
	key: string,
	change: FrontMatterChange,
	actor: FrontMatterActor,
): Promise<{ changed: boolean }> {
	return writeProtocol(deps, protocolId, actor, (text, registry) => {
		const source = text.toString();
		const first = parse(source, registry.parseOptions).children[0] as
			{ type: string; value?: string } | undefined;
		const yamlSource = first?.type === "yaml" ? first.value : undefined;
		const current = currentValue(yamlSource, key);
		const next = change(current);
		if (JSON.stringify(next) === JSON.stringify(current)) return;
		applyStructuredEdit(
			text,
			keyEdit(yamlSource, key, next),
			SYSTEM_ORIGIN,
			registry,
		);
	});
}

/**
 * The write as the plugin reader takes it: the same dependencies, with this instance's syntax registry,
 * the collaboration append and the refresh of this instance's open rooms after a commit.
 */
export function frontMatterWriter(
	deps: Omit<FrontMatterWriteDeps, "registry" | "appendIn" | "afterCommit">,
	registry: () => SyntaxRegistry,
	appendIn: AppendIn,
	afterCommit: (protocolId: string) => void,
): (
	protocolId: string,
	key: string,
	change: FrontMatterChange,
	actor: FrontMatterActor,
) => Promise<{ changed: boolean }> {
	return (protocolId, key, change, actor) =>
		editFrontMatter(
			{ ...deps, registry, appendIn, afterCommit },
			protocolId,
			key,
			change,
			actor,
		);
}
