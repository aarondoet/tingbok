/*
 * The webhook forms. The client imports these schemas for `form.preflight`, so they hold only Valibot
 * schemas and types: no server imports. Checkboxes arrive as repeated values (`events`) and `on` for a
 * ticked switch.
 */
import * as v from "valibot";

/** An endpoint: its URL, the events it receives and whether it is on. */
export const EndpointForm = v.object({
	url: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)),
	events: v.optional(v.array(v.string()), []),
	enabled: v.optional(v.boolean(), false),
});
export type EndpointForm = v.InferOutput<typeof EndpointForm>;

/** An endpoint's changes: the endpoint, then the same fields as the form. */
export const EndpointEditForm = v.object({
	endpointId: v.pipe(v.string(), v.uuid()),
	...EndpointForm.entries,
});
export type EndpointEditForm = v.InferOutput<typeof EndpointEditForm>;

/** One endpoint, by id (rotating its secret, deleting it, listing its deliveries). */
export const EndpointRef = v.object({
	endpointId: v.pipe(v.string(), v.uuid()),
});
export type EndpointRef = v.InferOutput<typeof EndpointRef>;

/** One delivery of one endpoint, by id. */
export const DeliveryRef = v.object({
	endpointId: v.pipe(v.string(), v.uuid()),
	deliveryId: v.pipe(v.string(), v.uuid()),
});
export type DeliveryRef = v.InferOutput<typeof DeliveryRef>;
