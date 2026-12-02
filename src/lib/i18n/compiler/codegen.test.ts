import { parseMessage } from "messageformat";
import { describe, expect, it } from "vitest";
import { msg, type Body } from "../runtime.ts";
import { bodyCode } from "./codegen.ts";

const code = (source: string) => bodyCode(parseMessage(source));
/** Evaluates a generated body, the way a generated module would. */
const run = (source: string, inputs: Record<string, unknown> = {}) => {
	const body = new Function(`return ${code(source)}`)() as Body;
	return msg("x", [[0, "en", body]])(inputs, { locale: "en" });
};

describe("bodyCode", () => {
	it("keeps plain text as a string literal", () => {
		expect(code("Hello")).toBe('"Hello"');
		expect(code("")).toBe('""');
	});

	it("compiles literals, function-only expressions and option variables", () => {
		expect(run("{|5| :number minimumFractionDigits=$d}", { d: "1" })).toBe(
			"5.0",
		);
		expect(run("[{:string}]")).toBe("[undefined]");
		expect(code("{|5| :number}")).toContain('c.e("5", "number", {})');
	});

	it("references declarations by identifier and inputs by name", () => {
		const body = code(
			".local $a = {$x :number}\n.local $b = {$a}\n{{{$b} {$y}}}",
		);
		expect(body).toContain('const d0 = c.e(c.v("x"), "number", {});');
		expect(body).toContain("const d1 = c.e(d0);");
		expect(
			run(".local $a = {$x :number}\n.local $b = {$a}\n{{{$b} {$y}}}", {
				x: 1000,
				y: "z",
			}),
		).toBe("1,000 z");
	});

	it("selects among variants with catch-alls as null keys", () => {
		const source =
			".input {$n :integer}\n.input {$k :string}\n.match $n $k\none a {{1a}}\n* a {{*a}}\n* * {{other}}";
		expect(code(source)).toContain('[["one","a"],[null,"a"],[null,null]]');
		expect(run(source, { n: 1, k: "a" })).toBe("1a");
		expect(run(source, { n: 2, k: "a" })).toBe("*a");
		expect(run(source, { n: 1, k: "b" })).toBe("other");
	});
});
