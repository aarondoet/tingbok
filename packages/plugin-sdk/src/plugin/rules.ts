/*
 * The rules of meeting types (`ctx.rules`): a plugin reports what it noticed about a protocol, and the rules whose
 * trigger it is start. What a trigger is called and what a rule may choose about it is declared in the manifest
 * (`ruleTriggers`).
 */

/** One occasion of a trigger. */
export interface RuleFiring {
	/** One of the plugin's own `ruleTriggers`, `<pluginId>/<name>`. */
	trigger: string;
	protocolId: string;
	/**
	 * Names the occasion within the protocol, in 1 to 200 characters: a rule starts once per key, however often it
	 * is reported. Use what the occasion is about, such as the id of a decision, or a fixed word for something that
	 * happens once.
	 */
	key: string;
	/**
	 * Whether the occasion is one that a rule with this config waits for, such as a number of people it names. The
	 * config is checked against the trigger's schema and has its defaults. Every rule of the trigger starts
	 * without it.
	 */
	matches?(config: Record<string, unknown>): boolean | Promise<boolean>;
}

/** `ctx.rules`: the rules of meeting types. */
export interface Rules {
	/**
	 * Starts the enabled rules of the protocol's meeting type that wait for this trigger, each after its own delay.
	 * What a rule then does is the choice of whoever manages the meeting type, so it runs whatever the rights are of
	 * whoever the code acts for. A rule added later does not start for earlier occasions, and nothing happens for a
	 * protocol that does not exist.
	 *
	 * It has a transaction of its own. Call it from the handler of an event the plugin emits with its change: the
	 * handler runs only when the change is stored, and again when the call fails.
	 */
	fire(firing: RuleFiring): Promise<void>;
}
