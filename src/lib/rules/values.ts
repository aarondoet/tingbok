/*
 * The rules of a meeting type as they are stored and as the editor validates them. Client-safe:
 * only Valibot and Temporal, so the form and the server share one definition.
 */
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";

/** Core's triggers: when a rule fires, relative to its protocol. Plugins add their own (`catalogue.ts`). */
export const TRIGGER_KINDS = [
	"before-start",
	"after-start",
	"after-publish",
	"on-create",
	"after-lock",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** Whether a rule's trigger is one of core's; any other is the id of a plugin's trigger. */
export function isCoreTrigger(kind: string): kind is TriggerKind {
	return (TRIGGER_KINDS as readonly string[]).includes(kind);
}

/** The id of a plugin's trigger: `<namespace>:<plugin>/<name>`. */
const PLUGIN_TRIGGER = /^[a-z0-9-]+:[a-z0-9-]+\/[a-z0-9-]+$/;

/** The longest offset the editor accepts, in minutes (about 69 days). */
export const OFFSET_MINUTES_MAX = 100_000;

/** The ISO duration of a whole number of minutes, as stored in a rule (`PT15M`). */
export function offsetOfMinutes(minutes: number): string {
	return Temporal.Duration.from({ minutes }).toString();
}

/**
 * A stored rule's trigger: one of core's kinds or the id of a plugin's trigger, an optional non-negative offset (an
 * ISO duration), and for a plugin's trigger its config, which is checked against the trigger's own schema.
 */
export const StoredTrigger = v.object({
	kind: v.pipe(
		v.string(),
		v.check(
			(kind) => isCoreTrigger(kind) || PLUGIN_TRIGGER.test(kind),
			"the trigger must be one of core's or a plugin's id",
		),
	),
	config: v.optional(v.record(v.string(), v.unknown())),
	offset: v.optional(
		v.pipe(
			v.string(),
			v.check((text) => {
				try {
					return Temporal.Duration.from(text).sign >= 0;
				} catch {
					return false;
				}
			}, "offset must be a non-negative ISO duration"),
		),
	),
});

/** A stored rule (`meeting_type.rules`). The action's config is checked against its own schema. */
export const StoredRule = v.object({
	id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
	trigger: StoredTrigger,
	action: v.object({
		id: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
		config: v.optional(v.record(v.string(), v.unknown()), {}),
	}),
	enabled: v.boolean(),
});
export type StoredRule = v.InferOutput<typeof StoredRule>;

export const StoredRules = v.array(StoredRule);
