/**
 * The message runtime. Generated message modules call `msg(key, definitions)`; the result is a
 * typed function `m.key(inputs?, options?)` returning text, with `m.key.parts(...)` for the part
 * list (markup included).
 *
 * A key resolves to the first locale in `chain(L)` in which an active source defines it, and
 * within that locale to the highest-priority active source. Formatting uses the resolved
 * definition's locale. The locale comes from the call's options or from the context provider
 * (the request on the server, the root layout data in the browser); no module state holds it.
 */
import { functions, type FormatContext } from "./functions.ts";
import { chain } from "./locales.ts";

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

/** What messages are resolved against. */
export type I18nContext = {
	locale: string;
	/** The active sources, highest priority first (core, `0`, last). */
	sources: readonly number[];
	/** Changes whenever the active sources change. */
	epoch: number;
	/** The zone instants are shown in. */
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

class Resolved {
	constructor(
		readonly value: unknown,
		readonly fn: string | undefined,
		readonly options: Record<string, unknown>,
	) {}
}

/** The helpers compiled message bodies call. */
export interface Ctx {
	/** An input by name (`undefined` when missing). */
	v(name: string): unknown;
	/** An expression: an argument with an optional function and options. */
	e(arg: unknown, fn?: string, options?: Record<string, unknown>): Resolved;
	/** Formats an expression to text. */
	f(value: Resolved): string;
	/** The plain value of a declared variable or an input (for options). */
	o(value: unknown): unknown;
	/** The index of the best variant; `null` keys are catch-alls. */
	s(
		selectors: readonly Resolved[],
		variants: readonly (readonly (string | null)[])[],
	): number;
}

export type Body = string | ((c: Ctx) => Part[]);
export type Definition = readonly [source: number, locale: string, body: Body];

const FSI = "⁨";
const PDI = "⁩";

type TextInfoSource = {
	getTextInfo?: () => { direction?: string };
	textInfo?: { direction?: string };
};

/** A locale's writing direction (`getTextInfo()`, or the older `textInfo` getter of some engines). */
export function textDirection(locale: TextInfoSource): string | undefined {
	return (locale.getTextInfo?.() ?? locale.textInfo)?.direction;
}

const rtl = new Map<string, boolean>();

/** Whether a locale is written right to left (placeholders are then bidi-isolated). */
export function isRtl(locale: string): boolean {
	let result = rtl.get(locale);
	if (result === undefined) {
		result = textDirection(new Intl.Locale(locale)) === "rtl";
		rtl.set(locale, result);
	}
	return result;
}

class Context implements Ctx {
	constructor(
		private readonly inputs: Inputs,
		private readonly format: FormatContext,
	) {}

	v(name: string): unknown {
		return Object.hasOwn(this.inputs, name) ? this.inputs[name] : undefined;
	}

	e(
		arg: unknown,
		fn?: string,
		options: Record<string, unknown> = {},
	): Resolved {
		if (arg instanceof Resolved) {
			const same = fn === undefined || fn === arg.fn;
			return new Resolved(
				arg.value,
				fn ?? arg.fn,
				same ? { ...arg.options, ...options } : options,
			);
		}
		return new Resolved(arg, fn, options);
	}

	f(value: Resolved): string {
		const fn = value.fn ?? "string";
		let text: string;
		try {
			text = functions[fn]!.format(value.value, value.options, this.format);
		} catch {
			// MessageFormat 2's fallback: the expression's source instead of a broken value.
			text = `{${value.fn ? `:${value.fn}` : "$"}}`;
		}
		return isRtl(this.format.locale) ? FSI + text + PDI : text;
	}

	o(value: unknown): unknown {
		return value instanceof Resolved ? value.value : value;
	}

	s(
		selectors: readonly Resolved[],
		variants: readonly (readonly (string | null)[])[],
	): number {
		let candidates = variants.map((keys, index) => ({
			keys,
			index,
			rank: [] as number[],
		}));
		selectors.forEach((selector, column) => {
			const keys = [
				...new Set(
					candidates.flatMap(({ keys }) =>
						keys[column] === null ? [] : [keys[column]!],
					),
				),
			];
			let matches: string[];
			try {
				matches = functions[selector.fn!]!.select!(
					selector.value,
					selector.options,
					this.format,
					keys,
				);
			} catch {
				matches = [];
			}
			candidates = candidates.filter(
				({ keys }) => keys[column] === null || matches.includes(keys[column]!),
			);
			for (const candidate of candidates) {
				const key = candidate.keys[column]!;
				candidate.rank.push(
					key === null ? matches.length : matches.indexOf(key),
				);
			}
		});
		candidates.sort((a, b) => {
			for (let i = 0; i < a.rank.length; i++) {
				if (a.rank[i] !== b.rank[i]) return a.rank[i]! - b.rank[i]!;
			}
			return a.index - b.index;
		});
		return candidates[0]!.index;
	}
}

let provider: () => I18nContext | undefined = () => undefined;

/** Connects where the current locale comes from (the server's request, the browser's page data). */
export function setContextProvider(next: () => I18nContext | undefined): void {
	provider = next;
}

/** The text of a part list: placeholders included, markup removed. */
export function toText(parts: readonly Part[]): string {
	return parts.map((part) => (typeof part === "string" ? part : "")).join("");
}

/** Creates a message from its definitions (called by generated modules). */
export function msg<
	I extends Inputs = NoInputs,
	M extends MarkupSchema = NoInputs,
>(key: string, definitions: readonly Definition[]): Msg<I, M> {
	const definitionLocales = [
		...new Set(definitions.map(([, locale]) => locale)),
	];
	const memo = new Map<string, Definition | undefined>();

	const resolve = (
		locale: string,
		sources: readonly number[],
		epoch: number,
	) => {
		const id = `${epoch}\u0000${sources.join(",")}\u0000${locale}`;
		if (!memo.has(id)) {
			let found: Definition | undefined;
			search: for (const candidate of chain(locale, definitionLocales)) {
				for (const source of sources) {
					found = definitions.find(([s, l]) => s === source && l === candidate);
					if (found) break search;
				}
			}
			memo.set(id, found);
		}
		return memo.get(id);
	};

	const parts = (inputs: Inputs = {}, options: CallOptions = {}): Part[] => {
		const context = provider();
		const locale = options.locale ?? context?.locale;
		if (!locale) {
			throw new Error(
				`The message "${key}" needs a locale: call it during a request or pass { locale }.`,
			);
		}
		const definition = resolve(
			locale,
			context?.sources ?? [0],
			context?.epoch ?? 0,
		);
		if (!definition) return [key];
		const [, definitionLocale, body] = definition;
		if (typeof body === "string") return [body];
		return body(
			new Context(inputs, {
				locale: definitionLocale,
				timeZone: options.timeZone ?? context?.timeZone,
			}),
		);
	};

	const message = (inputs?: Inputs, options?: CallOptions) =>
		toText(parts(inputs, options));
	return Object.assign(message, { key, parts }) as unknown as Msg<I, M>;
}
