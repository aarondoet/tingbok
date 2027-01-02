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

import type {
	CallOptions,
	I18nKey,
	MarkupPart,
	MarkupSchema,
	Msg,
	Part,
} from "./types.ts";

type Inputs = Record<string, unknown>;
type NoInputs = Record<never, never>;

export type { CallOptions, I18nKey, MarkupPart, MarkupSchema, Msg, Part };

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
/** A definition with its body; without one (client builds), the body comes from a loaded file. */
export type Definition = readonly [source: number, locale: string, body?: Body];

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

/** What a provider knows: outside a request, as in a job, there are active sources but no locale. */
export type ProvidedContext = Omit<I18nContext, "locale"> & { locale?: string };

let provider: () => ProvidedContext | undefined = () => undefined;

/** Connects where the current locale comes from (the server's request, the browser's page data). */
export function setContextProvider(
	next: () => ProvidedContext | undefined,
): void {
	provider = next;
}

/** The text of a part list: placeholders included, markup removed. */
export function toText(parts: readonly Part[]): string {
	return parts.map((part) => (typeof part === "string" ? part : "")).join("");
}

/** A definition's place: which source defines it in which locale. */
export type DefinitionRef = readonly [source: number, locale: string];

/**
 * The definition a key resolves to: the first locale in `chain(locale)` in which an active source
 * defines it, and within that locale the highest-priority source.
 */
export function resolveDefinition<
	D extends readonly [number, string, ...unknown[]],
>(
	definitions: readonly D[],
	locale: string,
	sources: readonly number[],
): D | undefined {
	const locales = [...new Set(definitions.map(([, l]) => l))];
	for (const candidate of chain(locale, locales)) {
		for (const source of sources) {
			const found = definitions.find(
				([s, l]) => s === source && l === candidate,
			);
			if (found) return found;
		}
	}
	return undefined;
}

/** Bodies loaded from per-locale message files, by key and `source:locale` (stage 2). */
const loaded = new Map<string, Map<string, Body>>();
let loadedVersion = 0;

/** Registers the bodies of one locale's message file. */
export function registerMessages(
	locale: string,
	messages: Readonly<
		Record<string, readonly (readonly [source: number, body: Body])[]>
	>,
): void {
	for (const [key, definitions] of Object.entries(messages)) {
		const bodies = loaded.get(key) ?? new Map<string, Body>();
		for (const [source, body] of definitions)
			bodies.set(`${source}:${locale}`, body);
		loaded.set(key, bodies);
	}
	loadedVersion++;
}

/** The locales that messages defined in `places` resolve to for a locale and the active sources. */
export function neededLocales(
	places: readonly (readonly DefinitionRef[])[],
	locale: string,
	sources: readonly number[],
): string[] {
	const locales = new Set<string>();
	for (const definitions of places) {
		const found = resolveDefinition(definitions, locale, sources);
		if (found) locales.add(found[1]);
	}
	return [...locales].sort();
}

/**
 * Loads the message files a chunk needs (stage 2; the build appends a call to every client chunk
 * that contains messages). The locale and the active sources come from the page's `<html>`,
 * written by the server. `places` says where the chunk's messages are defined, each place once: most
 * messages of a chunk share theirs, and every chunk carries the list.
 */
export async function loadMessages(
	files: Readonly<Record<string, string>>,
	places: readonly (readonly DefinitionRef[])[],
	{
		root = document.documentElement,
		load = (url: string) => import(/* @vite-ignore */ url),
	}: {
		root?: HTMLElement;
		load?: (
			url: string,
		) => Promise<{ default: Parameters<typeof registerMessages>[1] }>;
	} = {},
): Promise<void> {
	const sources = (root.dataset.i18nSources ?? "0").split(",").map(Number);
	const locales = neededLocales(places, root.lang, sources);
	const modules = await Promise.all(
		locales.map((locale) => load(files[locale]!)),
	);
	locales.forEach((locale, index) =>
		registerMessages(locale, modules[index]!.default),
	);
}

/** Where the build's appended code finds `loadMessages` (it cannot import it). */
export const LOADER = Symbol.for("tingbok.i18n.loadMessages");
(globalThis as Record<symbol, unknown>)[LOADER] = loadMessages;

/** Every message created so far, by its key: a stored key (a label kept as text) resolves back to its message. */
const created = new Map<string, Msg<never, never>>();

/**
 * The message a key names, or `undefined` when no loaded module creates it (a plugin that is not in the build).
 * Use it on the server: in the browser it finds only the messages that the code of the page uses.
 */
export function messageByKey(key: string): Msg<never, never> | undefined {
	return created.get(key);
}

/** Creates a message from its definitions (called by generated modules). */
export function msg<
	I extends Inputs = NoInputs,
	M extends MarkupSchema = NoInputs,
>(key: string, definitions: readonly Definition[]): Msg<I, M> {
	// The resolutions of one activation epoch (and one loaded-messages version): an epoch change
	// drops the earlier ones, so the memo does not grow with every change of the enablement.
	const memo = new Map<string, Definition | undefined>();
	let memoStamp = "";

	const resolve = (
		locale: string,
		sources: readonly number[],
		epoch: number,
	) => {
		const stamp = `${epoch}\u0000${loadedVersion}`;
		if (stamp !== memoStamp) {
			memo.clear();
			memoStamp = stamp;
		}
		const id = `${sources.join(",")}\u0000${locale}`;
		if (!memo.has(id)) {
			const bodies = loaded.get(key);
			const available = definitions.flatMap(
				([source, l, body]): Definition[] => {
					const found = body ?? bodies?.get(`${source}:${l}`);
					return found === undefined ? [] : [[source, l, found]];
				},
			);
			memo.set(id, resolveDefinition(available, locale, sources));
		}
		return memo.get(id);
	};

	const parts = (
		inputs: Inputs = {},
		options: CallOptions = {},
		sources?: readonly number[],
	): Part[] => {
		const context = provider();
		const locale = options.locale ?? context?.locale;
		if (!locale) {
			throw new Error(
				`The message "${key}" needs a locale: call it during a request or pass { locale }.`,
			);
		}
		const definition = resolve(
			locale,
			sources ?? context?.sources ?? [0],
			context?.epoch ?? 0,
		);
		if (!definition) return [key];
		const [, definitionLocale, body] = definition;
		if (typeof body === "string") return [body];
		return body!(
			new Context(inputs, {
				locale: definitionLocale,
				timeZone: options.timeZone ?? context?.timeZone,
			}),
		);
	};

	const message = (inputs?: Inputs, options?: CallOptions) =>
		toText(parts(inputs, options));
	const inSources = (
		sources: readonly number[],
		inputs?: Inputs,
		options?: CallOptions,
	) => toText(parts(inputs, options, sources));
	const made = Object.assign(message, {
		key,
		parts,
		inSources,
	}) as unknown as Msg<I, M>;
	created.set(key, made as unknown as Msg<never, never>);
	return made;
}

/**
 * The text of a message resolved against the given sources only, whether or not they are active: the
 * plugin admin names the plugins that do not run. The locale comes from the options or the request, as for
 * any call.
 */
export function textInSources(
	message: Msg,
	sources: readonly number[],
	options?: CallOptions,
): string {
	return (
		message as unknown as {
			inSources(
				sources: readonly number[],
				inputs?: Inputs,
				options?: CallOptions,
			): string;
		}
	).inSources(sources, undefined, options);
}
