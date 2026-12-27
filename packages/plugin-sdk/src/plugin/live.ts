/*
 * Live updates (`ctx.live` on the server, `useLive` in the browser, ADR 0086): a plugin tells the pages that are
 * open that something changed, on whatever instance they are connected to. The message carries nothing else: the
 * page asks again through its normal action, which checks what its reader may see.
 */
import type { GenericSchema, InferOutput } from "valibot";
import type { PluginDb } from "./context.ts";

/** What a topic is about, such as the id of a protocol: a few plain values, 1000 characters at most. */
export type LiveParams = Readonly<
	Record<string, string | number | boolean | undefined>
>;

/**
 * The parameters of each topic, by its full name (`<plugin id>/<topic>`). A plugin adds its own, so that `useLive`
 * is typed in its components and in those of other plugins:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginLiveTopics {
 *     "acme:polls/poll": { pollId: string };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginLiveTopics {}

export interface LiveTopicDefinition<
	S extends GenericSchema<unknown, LiveParams> = GenericSchema<
		unknown,
		LiveParams
	>,
> {
	/** The parameters. They come from the browser, so they are checked before `allow` sees them. */
	params: S;
	/** Visitors who are not signed in may listen as well, when `allow` lets them. */
	public?: boolean;
	/**
	 * Whether whoever listens may learn that this changed. It runs for that reader (`ctx.actor()`), when they start
	 * to listen and again before each message, so that a right that ended ends the messages too.
	 */
	allow(params: InferOutput<S>): boolean | Promise<boolean>;
}

/** `ctx.live`: telling open pages that something changed. */
export interface Live {
	/** Defines a topic of this plugin, once, in `setup`. The name is lowercase letters, digits and hyphens. */
	define<S extends GenericSchema<unknown, LiveParams>>(
		topic: string,
		definition: LiveTopicDefinition<S>,
	): void;
	/**
	 * Tells everyone who listens to a topic of this plugin with these params that it changed. It is sent when `tx`
	 * commits. A message can get lost, for example while the database restarts, so a page that must not miss a
	 * change also asks now and then.
	 *
	 * Everyone who listens learns when it is sent. Do not send it for something whose time is a secret.
	 */
	notify(tx: PluginDb, topic: string, params: LiveParams): Promise<void>;
}
