/** Who listens on a live connection, and whether they may: the plugin that defined the topic decides (ADR 0086). */
import type { LiveTopicDefinition, PluginId } from "@tingbok/plugin-sdk";
import { liveKey } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import type { Logger } from "../log.ts";
import type { Actor } from "../permissions/types.ts";
import { withTimeout } from "../with-timeout.ts";

/** Whoever opened the page: a signed-in user, or a visitor (`undefined`). */
export type Reader = string | undefined;

/** `ended`: the user's access to the app has ended. `failed`: the plugin gave no answer. */
export type Verdict = "allowed" | "denied" | "ended" | "failed";

export type ReadersDeps = {
	/** The topic with this full name, while its plugin runs. */
	topic(
		name: string,
	): { plugin: PluginId; definition: LiveTopicDefinition } | undefined;
	/** The user with their current groups; undefined when their access has ended. */
	actorOf(userId: string): Promise<Actor | undefined>;
	/** Runs a plugin's code for somebody. */
	run<T>(actor: Actor, fn: () => T): T;
	allowTimeoutMs: number;
	log: Pick<Logger, "error">;
};

/** A topic with params that its schema has checked. */
export type Subject = { key: string; topic: string; params: object };

export function createReaders(deps: ReadersDeps) {
	return {
		/** What a page asked to listen to, or undefined when there is no such topic or the params do not fit it. */
		subjectOf(topic: string, params: unknown): Subject | undefined {
			const found = deps.topic(topic);
			if (found === undefined) return undefined;
			const parsed = v.safeParse(found.definition.params, params);
			if (!parsed.success) return undefined;
			const key = liveKey(topic, parsed.output);
			return key === undefined
				? undefined
				: { key, topic, params: parsed.output };
		},

		/** Whether the reader may learn of changes of this subject now. */
		async ask(reader: Reader, { topic, params }: Subject): Promise<Verdict> {
			const found = deps.topic(topic);
			if (found === undefined) return "denied";
			const { plugin, definition } = found;
			if (reader === undefined && definition.public !== true) return "denied";
			try {
				const actor: Actor | undefined =
					reader === undefined
						? { kind: "anonymous" }
						: await deps.actorOf(reader);
				if (actor === undefined) return "ended";
				const allowed = await withTimeout(
					deps.run(actor, async () => definition.allow(params as never)),
					deps.allowTimeoutMs,
				);
				return allowed === true ? "allowed" : "denied";
			} catch (err) {
				deps.log.error(
					{ err, plugin, topic },
					"A plugin could not say who may listen to its live topic",
				);
				return "failed";
			}
		},
	};
}

export type Readers = ReturnType<typeof createReaders>;
