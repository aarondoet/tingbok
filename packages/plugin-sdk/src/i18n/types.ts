/**
 * The message reference types plugins and the host share: a message is a callable `Msg` with
 * `.parts()`, and an `I18nKey` is a reference to a message without inputs (`label: m.save`).
 * The runtime that resolves messages lives in the host; these types and the `Message` component
 * live in the SDK, so plugins never import host internals.
 */

export type MarkupPart = {
	type: "markup";
	kind: "open" | "close" | "standalone";
	name: string;
	options: Record<string, unknown>;
};

/** A formatted message part: text (placeholders already formatted) or markup. */
export type Part = string | MarkupPart;

export type CallOptions = {
	/** Formats in this locale instead of the request's. Required outside a request. */
	locale?: string;
	/** Shows instants in this zone instead of the request's. */
	timeZone?: string;
};

/** The shape of a message's markup: per tag, its options and whether it wraps content. */
export type MarkupSchema = Record<
	string,
	{ options: Record<string, unknown>; children?: true }
>;

type Inputs = Record<string, unknown>;
type NoInputs = Record<never, never>;

type CallArgs<I extends Inputs> = NoInputs extends I
	? [inputs?: I, options?: CallOptions]
	: [inputs: I, options?: CallOptions];

/** A message reference: call it for text, or use `.parts()` and the `Message` component. */
export interface Msg<
	I extends Inputs = NoInputs,
	M extends MarkupSchema = NoInputs,
> {
	(...args: CallArgs<I>): string;
	parts(...args: CallArgs<I>): Part[];
	readonly key: string;
	/** Type-only: the markup schema, for the `Message` component. */
	readonly markup?: M;
}

/** A label without inputs, passed as a message reference (`label: m.insert_todo`). */
export type I18nKey = Msg;
