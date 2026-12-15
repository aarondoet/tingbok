/*
 * The event registry of the webhooks (§10.7). Each core event has an outbox name (what the change
 * records), a type (what a receiver sees in `type`) and a strict payload schema. A protocol event's
 * data holds metadata and links only: ids, the label (the meeting type's name and the protocol date),
 * the date and an absolute link. No document text and no internal title can reach a receiver, and the
 * schema rejects any extra key.
 */
import * as v from "valibot";

/** The fields every protocol event carries. */
export type ProtocolFacts = {
	protocolId: string;
	slug: string;
	typeId: string;
	/** The meeting type's name, a public label. */
	typeName: string;
	/** The protocol's date (`YYYY-MM-DD`), or null while it has none. */
	date: string | null;
};

export type ProtocolData = {
	protocolId: string;
	typeId: string;
	/** The public label: the type's name and the date. */
	title: string;
	date: string | null;
	/** The absolute link to the protocol page, built from `PUBLIC_URL`. */
	url: string;
};

/** The label of a protocol: its type's name and its date. */
export function protocolTitle({ typeName, date }: ProtocolFacts): string {
	return date === null ? typeName : `${typeName}, ${date}`;
}

/** The data of a protocol event, as the receiver gets it. */
export function protocolData(
	facts: ProtocolFacts,
	publicUrl: string,
): ProtocolData {
	return {
		protocolId: facts.protocolId,
		typeId: facts.typeId,
		title: protocolTitle(facts),
		date: facts.date,
		url: `${publicUrl.replace(/\/$/, "")}/protocols/${facts.slug}`,
	};
}

const uuid = v.pipe(v.string(), v.uuid());
const isoDate = v.nullable(
	v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/, "a date")),
);
const protocolFields = {
	protocolId: uuid,
	typeId: uuid,
	title: v.string(),
	date: isoDate,
	url: v.pipe(v.string(), v.url()),
};

/** One core event: the outbox name, the receiver's type, and the schema of its data. */
export type CoreWebhookEvent = {
	outbox: string;
	type: string;
	schema: v.GenericSchema;
};

export const CORE_WEBHOOK_EVENTS = [
	{
		outbox: "core:protocol.created",
		type: "protocol.created",
		schema: v.strictObject(protocolFields),
	},
	{
		outbox: "core:protocol.status-change",
		type: "protocol.status-changed",
		schema: v.strictObject({
			...protocolFields,
			from: v.string(),
			to: v.string(),
		}),
	},
	{
		outbox: "core:protocol.published",
		type: "protocol.published",
		schema: v.strictObject(protocolFields),
	},
	{
		outbox: "core:protocol.unpublished",
		type: "protocol.unpublished",
		schema: v.strictObject(protocolFields),
	},
	{
		outbox: "core:protocol.deleted",
		type: "protocol.deleted",
		schema: v.strictObject(protocolFields),
	},
	{
		outbox: "core:agenda.lock",
		type: "agenda.locked",
		schema: v.strictObject({
			...protocolFields,
			lockedAt: v.pipe(v.string(), v.minLength(1)),
		}),
	},
	{
		outbox: "core:attachment.added",
		type: "attachment.added",
		schema: v.strictObject({
			...protocolFields,
			attachmentId: uuid,
			access: v.picklist(["public", "internal"]),
		}),
	},
	{
		outbox: "core:plugin.enabled",
		type: "plugin.enabled",
		schema: v.strictObject({
			pluginId: v.pipe(v.string(), v.minLength(1)),
			version: v.string(),
		}),
	},
] as const satisfies readonly CoreWebhookEvent[];

/** The receiver's type of an outbox event name, or undefined when it is not a webhook event. */
export function typeOfCoreEvent(outbox: string): string | undefined {
	return CORE_WEBHOOK_EVENTS.find((event) => event.outbox === outbox)?.type;
}

/** The plugin events subscribed at startup (`<plugin>/<event>`), which endpoints may choose. */
const pluginEventTypes = new Set<string>();

/** Records a plugin event that endpoints may subscribe to. */
export function registerPluginEventType(name: string): void {
	pluginEventTypes.add(name);
}

/** Every event type an endpoint may subscribe to: the core types, then the plugin events. */
export function knownEventTypes(): string[] {
	return [
		...CORE_WEBHOOK_EVENTS.map((event) => event.type),
		...[...pluginEventTypes].sort(),
	];
}
