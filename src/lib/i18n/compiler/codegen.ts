/** Generates the JavaScript body of a compiled message definition. */
import type { Model } from "messageformat";

const str = (value: string) => JSON.stringify(value);

/**
 * A message definition as a JavaScript expression: a string literal for plain text, otherwise a
 * function `(c) => Part[]` over the runtime's helpers (see `Ctx` in `runtime.ts`).
 */
export function bodyCode(model: Model.Message): string {
	if (
		model.type === "message" &&
		model.declarations.length === 0 &&
		model.pattern.every((part) => typeof part === "string")
	) {
		return str(model.pattern.join(""));
	}

	const idents = new Map<string, string>();
	const ref = (name: string) => idents.get(name) ?? `c.v(${str(name)})`;
	const value = (v: Model.Literal | Model.VariableRef) =>
		v.type === "literal" ? str(v.value) : ref(v.name);
	const options = (opts: Model.Options | undefined) => {
		const entries = Object.entries(opts ?? {}).map(
			([name, v]) =>
				`${str(name)}: ${v.type === "literal" ? str(v.value) : `c.o(${ref(v.name)})`}`,
		);
		return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
	};
	const expression = (expr: Model.Expression) => {
		const arg = expr.arg ? value(expr.arg) : "undefined";
		const fn = expr.functionRef;
		return fn
			? `c.e(${arg}, ${str(fn.name)}, ${options(fn.options)})`
			: `c.e(${arg})`;
	};
	const pattern = (parts: Model.Pattern) =>
		`[${parts
			.map((part) => {
				if (typeof part === "string") return str(part);
				if (part.type === "expression") return `c.f(${expression(part)})`;
				return `{ type: "markup", kind: ${str(part.kind)}, name: ${str(part.name)}, options: ${options(part.options)} }`;
			})
			.join(", ")}]`;

	const lines = model.declarations.map((declaration) => {
		const ident = `d${idents.size}`;
		const line = `const ${ident} = ${expression(declaration.value)};`;
		idents.set(declaration.name, ident);
		return line;
	});

	if (model.type === "message") {
		lines.push(`return ${pattern(model.pattern)};`);
	} else {
		const variants = model.variants.map((v) => `() => ${pattern(v.value)}`);
		const keys = model.variants.map((v) =>
			v.keys.map((key) => (key.type === "*" ? null : key.value)),
		);
		const selectors = model.selectors.map((s) => ref(s.name));
		lines.push(
			`return [${variants.join(", ")}][c.s([${selectors.join(", ")}], ${JSON.stringify(keys)})]();`,
		);
	}
	return `(c) => {\n\t\t${lines.join("\n\t\t")}\n\t}`;
}
