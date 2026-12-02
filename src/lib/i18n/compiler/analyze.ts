/**
 * Parses one MessageFormat 2 definition and collects what the compiler needs: the inputs with
 * their annotations, the select keys of `:string` selectors, the markup tags with their options,
 * and every error (syntax, data model, unknown or non-selecting functions, unbalanced markup).
 */
import {
	type Model,
	MessageSyntaxError,
	parseMessage,
	validate,
} from "messageformat";
import { functions } from "../functions.ts";

export type InputInfo = {
	/** The function the input is annotated with, if any. */
	fn: string | undefined;
	/** The literal keys it is matched against when it selects with `:string`. */
	selectKeys: Set<string>;
};

export type MarkupInfo = {
	/** Option names; a variable option names the input it takes its value from. */
	options: Map<string, { variable?: string }>;
	/** True when the tag is used as `{#tag}…{/tag}`. */
	children: boolean;
};

export type Analysis = {
	model: Model.Message;
	inputs: Map<string, InputInfo>;
	markup: Map<string, MarkupInfo>;
};

export type AnalysisError = { message: string; position?: number };

export type AnalysisResult =
	{ ok: true; analysis: Analysis } | { ok: false; errors: AnalysisError[] };

export function analyze(source: string): AnalysisResult {
	let model: Model.Message;
	try {
		model = parseMessage(source);
	} catch (error) {
		const syntax = error as MessageSyntaxError;
		return {
			ok: false,
			errors: [
				{ message: `syntax error (${syntax.type})`, position: syntax.start },
			],
		};
	}
	const errors: AnalysisError[] = [];
	validate(model, (type) =>
		errors.push({ message: `invalid message (${type})` }),
	);

	const inputs = new Map<string, InputInfo>();
	const markup = new Map<string, MarkupInfo>();
	/** Declared variables and the function each is (directly or indirectly) annotated with. */
	const declared = new Map<string, string | undefined>();

	const input = (name: string, fn: string | undefined) => {
		const info = inputs.get(name);
		if (!info) inputs.set(name, { fn, selectKeys: new Set() });
		else if (info.fn === undefined) info.fn = fn;
	};
	/** A variable read in an expression or an option: an input unless declared. */
	const use = (name: string, fn?: string) => {
		if (declared.has(name)) return declared.get(name);
		input(name, fn);
		return fn;
	};
	const options = (opts: Model.Options | undefined) => {
		for (const value of Object.values(opts ?? {})) {
			if (value.type === "variable") use(value.name);
		}
	};
	const expression = (expr: Model.Expression): string | undefined => {
		const fn = expr.functionRef?.name;
		if (fn !== undefined && !(fn in functions)) {
			errors.push({ message: `unknown function :${fn}` });
		}
		options(expr.functionRef?.options);
		if (expr.arg?.type === "variable") return use(expr.arg.name, fn) ?? fn;
		return fn;
	};

	for (const declaration of model.declarations) {
		const fn = expression(declaration.value);
		declared.set(declaration.name, fn);
	}

	const pattern = (parts: Model.Pattern) => {
		const open: string[] = [];
		for (const part of parts) {
			if (typeof part === "string") continue;
			if (part.type === "expression") {
				expression(part);
				continue;
			}
			options(part.options);
			const info = markup.get(part.name) ?? {
				options: new Map(),
				children: false,
			};
			markup.set(part.name, info);
			for (const [name, value] of Object.entries(part.options ?? {})) {
				info.options.set(
					name,
					value.type === "variable" ? { variable: value.name } : {},
				);
			}
			if (part.kind === "open") {
				info.children = true;
				open.push(part.name);
			} else if (part.kind === "close") {
				const top = open.pop();
				if (top !== part.name) {
					errors.push({
						message: `unbalanced markup: {/${part.name}} closes ${top ? `{#${top}}` : "nothing"}`,
					});
				}
			}
		}
		for (const name of open) {
			errors.push({ message: `unbalanced markup: {#${name}} is never closed` });
		}
	};

	if (model.type === "message") {
		pattern(model.pattern);
	} else {
		model.selectors.forEach((selector, column) => {
			const fn = declared.get(selector.name);
			if (fn !== undefined && !functions[fn]?.select) {
				errors.push({ message: `:${fn} cannot select` });
			}
			const info = inputs.get(selector.name);
			if (fn === "string" && info) {
				for (const variant of model.variants) {
					const key = variant.keys[column];
					if (key?.type === "literal") info.selectKeys.add(key.value);
				}
			}
		});
		for (const variant of model.variants) pattern(variant.value);
	}

	return errors.length > 0
		? { ok: false, errors }
		: { ok: true, analysis: { model, inputs, markup } };
}
