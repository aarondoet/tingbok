/*
 * The rules of a meeting type as they are stored and as the editor validates them. Client-safe:
 * only Valibot and Temporal, so the form and the server share one definition.
 */
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";

/** When a rule fires, relative to its protocol. */
export const TRIGGER_KINDS = [
	"before-start",
	"after-start",
	"after-publish",
	"on-create",
	"after-lock",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** The kinds measured from the protocol's start; they need a start time. */
export const START_TRIGGERS: readonly TriggerKind[] = [
	"before-start",
	"after-start",
];

/** The longest offset the editor accepts, in minutes (about 69 days). */
export const OFFSET_MINUTES_MAX = 100_000;

/** The ISO duration of a whole number of minutes, as stored in a rule (`PT15M`). */
export function offsetOfMinutes(minutes: number): string {
	return Temporal.Duration.from({ minutes }).toString();
}

/** A stored rule's trigger: the kind and an optional non-negative offset (an ISO duration). */
export const StoredTrigger = v.object({
	kind: v.picklist(TRIGGER_KINDS),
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
