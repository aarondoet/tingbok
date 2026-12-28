/*
 * One import, step by step: first every protocol is created and its items get their numbers, then the texts are
 * written, so a reference to a protocol further down has its number too. The server remembers each step, so an import
 * that broke off goes on when it is started again.
 */
import type { ActionsClient, PluginActions } from "@tingbok/plugin-sdk";
import { ATTACHMENTS_PATH, type TargetState } from "./actions.ts";
import { TooLarge } from "./files.ts";
import type { SourceAttachment, SourceProtocol } from "./source.ts";

export type SkipReason = "missing" | "too-large" | "refused";

/** What became of a protocol. */
export interface Outcome {
	key: string;
	name: string;
	state: "waiting" | "done" | "failed";
	/** Its address here, once it exists. */
	path?: string;
	/** Why it failed, when a plugin gave a reason. */
	reason?: string;
	/** The numbers of the people who are not in its attendance list. */
	leftOut: string[];
	skipped: { name: string; reason: SkipReason }[];
}

/** Who somebody in the files is here. */
export type Identity = { personId: string } | { guest: string };

export interface Job {
	/** The protocols to import, with where they go. */
	protocols: readonly (SourceProtocol & { typeId: string; date: string })[];
	/** All keys in the files, those of protocols imported before too: their numbers are used again. */
	keys: readonly string[];
	people: readonly { source: string; is: Identity }[];
	to: TargetState;
	/** The largest attachment to send. */
	attachmentMax: number;
}

export interface Connection {
	actions: Pick<
		ActionsClient<PluginActions["tingbok:import"]>,
		"begin" | "create" | "write" | "finish"
	>;
	fetch: typeof fetch;
}

/** The reason a plugin gave for refusing something. */
function reasonOf(error: unknown): { reason?: string } {
	const body = (error as { body?: { code?: unknown; message?: unknown } })
		?.body;
	return body?.code === "action-refused" && typeof body.message === "string"
		? { reason: body.message }
		: {};
}

/** Sends an attachment. Answers why it was left out; throws when the server cannot be reached. */
async function send(
	{ fetch }: Connection,
	key: string,
	{ name, access, mime, file }: SourceAttachment,
	limit: number,
): Promise<SkipReason | undefined> {
	const form = new FormData();
	form.set("key", key);
	form.set("name", name);
	form.set("access", access);
	try {
		const bytes = await file.read(limit);
		form.set("file", new File([bytes], name, { type: mime }));
	} catch (error) {
		return error instanceof TooLarge ? "too-large" : "missing";
	}
	const { ok, status } = await fetch(ATTACHMENTS_PATH, {
		method: "POST",
		body: form,
	});
	if (ok) return undefined;
	if (status === 413) return "too-large";
	if (status < 500 && status !== 401 && status !== 403) return "refused";
	throw new Error(`The upload failed with ${status}`);
}

/** Imports the protocols, the oldest first, and tells what became of each as it goes. */
export async function runImport(
	{ protocols, keys, people, to, attachmentMax }: Job,
	connection: Connection,
	report: (outcomes: readonly Outcome[]) => void,
): Promise<void> {
	const { actions } = connection;
	const sorted = protocols.toSorted((a, b) => (a.date < b.date ? -1 : 1));
	const outcomes = new Map<string, Outcome>(
		sorted.map(({ key, name, missing }) => [
			key,
			{
				key,
				name,
				state: "waiting",
				leftOut: [],
				skipped: missing.map((name) => ({ name, reason: "missing" })),
			},
		]),
	);
	const change = (key: string, by: Partial<Outcome>) => {
		outcomes.set(key, { ...outcomes.get(key)!, ...by });
		report([...outcomes.values()]);
	};
	report([...outcomes.values()]);

	const { batchId } = await actions.begin({
		keys: [...keys],
		people: [...people],
	});
	for (const { key, typeId, date, text } of sorted) {
		try {
			change(key, await actions.create({ batchId, key, typeId, date, text }));
		} catch (error) {
			change(key, { state: "failed", ...reasonOf(error) });
		}
	}
	for (const { key, text, attachments } of sorted) {
		if (outcomes.get(key)!.state === "failed") continue;
		try {
			change(key, await actions.write({ key, text }));
			for (const attachment of attachments) {
				const reason = await send(connection, key, attachment, attachmentMax);
				if (reason === undefined) continue;
				const { skipped } = outcomes.get(key)!;
				change(key, {
					skipped: [...skipped, { name: attachment.name, reason }],
				});
			}
			await actions.finish({ key, to });
			change(key, { state: "done" });
		} catch (error) {
			change(key, { state: "failed", ...reasonOf(error) });
		}
	}
}
